/* spec: ARCHITECTURE §3.4 — audio.edl, audio.exportMix (restores mute & In/Out state in finally) */
TX.readClipGainDb = function (cl) {
  var gainDb = 0;
  try {
    if (cl && cl.components) {
      for (var ci = 0; ci < cl.components.numItems; ci++) {
        var comp = cl.components[ci];
        if (!comp || !comp.properties) {
          continue;
        }
        if (
          comp.matchName === 'AE.ADBE AudVolume' ||
          comp.displayName === 'Volume' ||
          comp.displayName === 'G\u0142o\u015bno\u015b\u0107'
        ) {
          var levelProp = null;
          var fallbackNumericProp = null;
          for (var pi = 0; pi < comp.properties.numItems; pi++) {
            var prop = comp.properties[pi];
            if (!prop || typeof prop.getValue !== 'function') {
              continue;
            }
            var dn = String(prop.displayName || '').toLowerCase();
            var mn = String(prop.matchName || '').toLowerCase();
            if (
              dn === 'level' ||
              dn === 'poziom' ||
              dn === 'pegel' ||
              dn === 'niveau' ||
              dn === 'nivel' ||
              dn === 'livello' ||
              mn.indexOf('level') !== -1
            ) {
              levelProp = prop;
              break;
            }
            if (!fallbackNumericProp && dn !== 'bypass' && dn !== 'obej\u015bcie') {
              try {
                var probeVal = prop.getValue();
                if (typeof probeVal === 'number' && isFinite(probeVal)) {
                  fallbackNumericProp = prop;
                }
              } catch (ignoreProbe) {}
            }
          }
          var chosen = levelProp || fallbackNumericProp;
          if (chosen) {
            var rawVal = chosen.getValue();
            if (typeof rawVal === 'number' && isFinite(rawVal)) {
              if (rawVal <= 0) {
                gainDb = -96;
              } else {
                var db = (20 * Math.log(rawVal)) / Math.LN10 + 15;
                gainDb = Math.abs(db) < 0.001 ? 0 : Math.round(db * 100) / 100;
              }
            }
          }
          return gainDb;
        }
      }
    }
  } catch (ignoreGain) {}
  return gainDb;
};

TX.handlers['audio.edl'] = function (params) {
  if (!params || !params.range) {
    throw TX.err('BAD_PARAMS', 'range is required');
  }
  var seq = TX.findSequence(params.sequenceId);
  var settings = null;
  try {
    settings = seq.getSettings ? seq.getSettings() : null;
  } catch (ignore) {}
  var sampleRate = TX.readAudioSampleRate(settings);
  var rStart = String(params.range.startTicks);
  var rEnd = String(params.range.endTicks);

  var anySolo = false;
  var t;
  if (params.tracks === 'unmuted' && seq.audioTracks) {
    for (t = 0; t < seq.audioTracks.numTracks; t++) {
      var trS = seq.audioTracks[t];
      if (trS && typeof trS.isSolo === 'function' && trS.isSolo()) {
        anySolo = true;
        break;
      }
    }
  }

  var clips = [];
  var unsupported = [];
  if (seq.audioTracks) {
    for (t = 0; t < seq.audioTracks.numTracks; t++) {
      var tr = seq.audioTracks[t];
      if (!tr) {
        continue;
      }
      if (params.tracks === 'unmuted') {
        if (anySolo) {
          if (typeof tr.isSolo !== 'function' || !tr.isSolo()) {
            continue;
          }
        } else if (typeof tr.isMuted === 'function' && tr.isMuted()) {
          continue;
        }
      } else if (params.tracks && params.tracks.indexOf(t) === -1) {
        continue;
      }
      if (!tr.clips) {
        continue;
      }
      for (var c = 0; c < tr.clips.numItems; c++) {
        var cl = tr.clips[c];
        if (!cl || cl.disabled) {
          continue;
        }
        var cs = TX.toTickString(cl.start);
        var ce = TX.toTickString(cl.end);
        if (TX.cmpTicks(ce, rStart) <= 0 || TX.cmpTicks(cs, rEnd) >= 0) {
          continue;
        }
        var pi = cl.projectItem;
        var mp = '';
        try {
          mp = pi && typeof pi.getMediaPath === 'function' ? String(pi.getMediaPath() || '') : '';
        } catch (ignoreMp) {}
        var isOffline = false;
        try {
          isOffline = pi && typeof pi.isOffline === 'function' ? !!pi.isOffline() : false;
        } catch (ignoreOff) {}
        if (isOffline) {
          unsupported.push({ mediaPath: mp || String(cl.name || ''), reason: 'offline' });
          continue;
        }
        if (!mp) {
          unsupported.push({ mediaPath: String(cl.name || ''), reason: 'no_media_path' });
          continue;
        }
        var clipStartSec = TX.ticksToSeconds(TX.cmpTicks(cs, rStart) < 0 ? rStart : cs);
        var clipEndSec = TX.ticksToSeconds(TX.cmpTicks(ce, rEnd) > 0 ? rEnd : ce);
        var trimStartSec = TX.cmpTicks(cs, rStart) < 0 ? TX.ticksToSeconds(TX.subPosTicks(rStart, cs)) : 0;
        var speed = TX.getClipSpeed(cl);
        var inSec = TX.ticksToSeconds(TX.toTickString(cl.inPoint)) + trimStartSec * speed;
        var outSec = inSec + (clipEndSec - clipStartSec) * speed;
        clips.push({
          mediaPath: mp,
          srcInSec: inSec,
          srcOutSec: outSec,
          timelineStartSec: clipStartSec,
          timelineEndSec: clipEndSec,
          speed: speed,
          gainDb: TX.readClipGainDb(cl),
          trackIndex: t,
          channel: 'mix'
        });
      }
    }
  }
  return {
    sampleRate: sampleRate,
    range: { startTicks: rStart, endTicks: rEnd },
    clips: clips,
    unsupported: unsupported
  };
};

TX.handlers['audio.exportMix'] = function (params) {
  if (!params || !params.outPath || !params.range) {
    throw TX.err('BAD_PARAMS', 'outPath and range are required');
  }
  var seq = TX.findSequence(params.sequenceId);
  var prevMutes = [];
  var t;
  if (seq.audioTracks) {
    for (t = 0; t < seq.audioTracks.numTracks; t++) {
      prevMutes.push(seq.audioTracks[t].isMuted ? !!seq.audioTracks[t].isMuted() : false);
    }
  }
  var prevInRaw = null;
  var prevOutRaw = null;
  try {
    if (typeof seq.getInPointAsTime === 'function') {
      prevInRaw = TX.toTickString(seq.getInPointAsTime());
    }
  } catch (ignorePrevIn) {}
  try {
    if (typeof seq.getOutPointAsTime === 'function') {
      prevOutRaw = TX.toTickString(seq.getOutPointAsTime());
    }
  } catch (ignorePrevOut) {}

  try {
    if (seq.audioTracks && params.tracks && params.tracks.length > 0) {
      for (t = 0; t < seq.audioTracks.numTracks; t++) {
        var keep = params.tracks.indexOf(t) !== -1;
        if (typeof seq.audioTracks[t].setMute === 'function') {
          seq.audioTracks[t].setMute(keep ? 0 : 1);
        }
      }
    }
    if (typeof seq.setInPoint === 'function') {
      seq.setInPoint(TX.ticksToSeconds(params.range.startTicks));
    }
    if (typeof seq.setOutPoint === 'function') {
      seq.setOutPoint(TX.ticksToSeconds(params.range.endTicks));
    }
    if (typeof seq.exportAsMediaDirect !== 'function') {
      throw TX.err('UNSUPPORTED', 'Sequence.exportAsMediaDirect is not available');
    }
    var outFile = typeof File !== 'undefined' ? new File(String(params.outPath)) : null;
    var outNative = outFile && outFile.fsName ? String(outFile.fsName) : String(params.outPath);
    var presetNative = params.presetPath ? TX.toNativePath(params.presetPath) : '';
    try {
      if (outFile && outFile.parent && !outFile.parent.exists && typeof outFile.parent.create === 'function') {
        outFile.parent.create();
      }
    } catch (ignoreMkdir) {}
    var res = seq.exportAsMediaDirect(outNative, presetNative, 1);
    if (res === false) {
      throw TX.err('DOM_ERROR', 'Sequence.exportAsMediaDirect returned failure');
    }
    if (typeof File !== 'undefined') {
      var checkOut = new File(outNative);
      if (!checkOut.exists) {
        throw TX.err('DOM_ERROR', 'exportAsMediaDirect did not create output file: ' + outNative);
      }
    }
    return { path: outNative };
  } finally {
    if (seq.audioTracks) {
      for (t = 0; t < prevMutes.length; t++) {
        if (typeof seq.audioTracks[t].setMute === 'function') {
          seq.audioTracks[t].setMute(prevMutes[t] ? 1 : 0);
        }
      }
    }
    try {
      if (prevInRaw !== null && typeof seq.setInPoint === 'function') {
        seq.setInPoint(TX.ticksToSeconds(prevInRaw));
      }
    } catch (ignoreRestoreIn) {}
    try {
      if (prevOutRaw !== null && typeof seq.setOutPoint === 'function') {
        seq.setOutPoint(TX.ticksToSeconds(prevOutRaw));
      }
    } catch (ignoreRestoreOut) {}
  }
};
