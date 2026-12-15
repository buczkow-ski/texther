/* spec: ARCHITECTURE §3.4 — sequence.* handlers */
TX.readInOut = function (seq) {
  var inT = '0';
  var outT = '0';
  var hasIn = false;
  var hasOut = false;
  try {
    if (typeof seq.getInPointAsTime === 'function') {
      inT = TX.toTickString(seq.getInPointAsTime());
      hasIn = true;
    }
  } catch (ignore1) {}
  try {
    if (typeof seq.getOutPointAsTime === 'function') {
      outT = TX.toTickString(seq.getOutPointAsTime());
      hasOut = true;
    }
  } catch (ignore2) {}
  var validIn = hasIn && TX.cmpTicks(inT, '0') >= 0;
  var validOut = hasOut && TX.cmpTicks(outT, '0') >= 0;
  var isSet = validIn && validOut && TX.cmpTicks(outT, inT) > 0;
  if (!isSet) {
    return { 'in': '0', out: '0', isSet: false };
  }
  return { 'in': inT, out: outT, isSet: true };
};

TX.buildSeqByItemNodeId = function (proj) {
  var map = {};
  if (proj && proj.sequences) {
    for (var i = 0; i < proj.sequences.numSequences; i++) {
      var s = proj.sequences[i];
      if (!s) {
        continue;
      }
      try {
        if (s.projectItem && s.projectItem.nodeId) {
          map[String(s.projectItem.nodeId)] = String(s.sequenceID);
        }
      } catch (ignorePi) {}
    }
  }
  return map;
};

TX.serializeComponents = function (clip, filter, withValues) {
  var out = [];
  if (!clip || !clip.components) {
    return out;
  }
  var includeValues = withValues !== false;
  for (var i = 0; i < clip.components.numItems; i++) {
    var comp = clip.components[i];
    if (!comp) {
      continue;
    }
    if (filter && filter !== true) {
      if (filter.indexOf(comp.matchName) === -1 && filter.indexOf(comp.displayName) === -1) {
        continue;
      }
    }
    var params = [];
    if (comp.properties) {
      for (var j = 0; j < comp.properties.numItems; j++) {
        var p = comp.properties[j];
        if (!p) {
          continue;
        }
        var tv = false;
        try {
          if (typeof p.isTimeVarying === 'function') {
            tv = !!p.isTimeVarying();
          }
        } catch (ignoreTv) {}
        var val = null;
        var keys = [];
        if (includeValues) {
          try {
            if (typeof p.getValue === 'function') {
              val = TX.safeCloneValue(p.getValue());
            }
          } catch (ignoreVal) {
            val = null;
          }
          if (tv && typeof p.getKeys === 'function') {
            var rawKeys = null;
            try {
              rawKeys = p.getKeys();
            } catch (ignoreKeys) {
              rawKeys = null;
            }
            if (rawKeys) {
              for (var k = 0; k < rawKeys.length; k++) {
                try {
                  var kt = TX.clipTimeToTimelineTicks(clip, rawKeys[k]);
                  var kv = val;
                  if (typeof p.getValueAtKey === 'function') {
                    kv = TX.safeCloneValue(p.getValueAtKey(rawKeys[k]));
                  }
                  keys.push({ ticks: kt, value: kv });
                } catch (ignoreKeyRead) {}
              }
            }
          }
        }
        var dispName = '';
        try {
          dispName = String(p.displayName || '');
        } catch (ignoreName) {}
        params.push({
          index: j,
          displayName: dispName,
          timeVarying: tv,
          value: val,
          keys: keys
        });
      }
    }
    out.push({
      index: i,
      displayName: String(comp.displayName || ''),
      matchName: String(comp.matchName || ''),
      params: params
    });
  }
  return out;
};

TX.serializeTracks = function (seq, trackType, opts, seqByItemNodeId) {
  var list = trackType === 'audio' ? seq.audioTracks : seq.videoTracks;
  var out = [];
  if (!list) {
    return out;
  }
  var nestMap = seqByItemNodeId || null;
  if (!nestMap) {
    try {
      nestMap = TX.buildSeqByItemNodeId(TX.requireProject());
    } catch (ignoreMap) {
      nestMap = {};
    }
  }
  for (var t = 0; t < list.numTracks; t++) {
    var tr = list[t];
    var clips = [];
    if (tr && tr.clips) {
      for (var c = 0; c < tr.clips.numItems; c++) {
        var cl = tr.clips[c];
        if (!cl) {
          continue;
        }
        var pi = cl.projectItem || null;
        var mediaPath = null;
        try {
          mediaPath = pi && typeof pi.getMediaPath === 'function' ? pi.getMediaPath() || null : null;
        } catch (ignoreMp) {}
        var isSeq = false;
        try {
          isSeq = pi && typeof pi.isSequence === 'function' ? !!pi.isSequence() : false;
        } catch (ignoreIsSeq) {}
        var offline = false;
        try {
          offline = pi && typeof pi.isOffline === 'function' ? !!pi.isOffline() : false;
        } catch (ignoreOff) {}
        var isMogrt = false;
        try {
          isMogrt = typeof cl.isMGT === 'function' ? !!cl.isMGT() : false;
        } catch (ignoreMgt) {}
        var isAdj = false;
        try {
          isAdj = typeof cl.isAdjustmentLayer === 'function' ? !!cl.isAdjustmentLayer() : !!cl.isAdjustmentLayer;
        } catch (ignoreAdj) {}
        var mediaType = isSeq
          ? 'sequence'
          : isMogrt
            ? 'graphic'
            : trackType === 'audio'
              ? 'audio'
              : cl.mediaType
                ? String(cl.mediaType)
                : 'video';
        var clSpeed = TX.getClipSpeed(cl);
        var clRev = false;
        try {
          if (typeof cl.isSpeedReversed === 'function') {
            clRev = !!cl.isSpeedReversed();
          }
        } catch (ignoreRev) {}
        var snap = {
          ref: {
            sequenceId: String(seq.sequenceID),
            trackType: trackType,
            trackIndex: t,
            clipIndex: c,
            nodeId: String(cl.nodeId)
          },
          name: String(cl.name || ''),
          startTicks: TX.toTickString(cl.start),
          endTicks: TX.toTickString(cl.end),
          inTicks: TX.toTickString(cl.inPoint),
          outTicks: TX.toTickString(cl.outPoint),
          speed: clSpeed,
          reversed: clRev,
          disabled: !!cl.disabled,
          selected: typeof cl.isSelected === 'function' ? !!cl.isSelected() : false,
          mediaPath: mediaPath,
          projectItemNodeId: pi ? String(pi.nodeId) : null,
          isSequence: isSeq,
          isMogrt: isMogrt,
          isAdjustmentLayer: isAdj,
          offline: offline,
          mediaType: mediaType
        };
        if (isSeq && pi) {
          var nestedId = pi.nestedSequenceId ? String(pi.nestedSequenceId) : nestMap[String(pi.nodeId)] || '';
          if (nestedId) {
            snap.nestedSequenceId = nestedId;
          }
        }
        if (opts && opts.components) {
          snap.components = TX.serializeComponents(cl, opts.components, true);
        }
        clips.push(snap);
      }
    }
    var trackSnap = {
      index: t,
      name: String((tr && tr.name) || (trackType === 'audio' ? 'A' : 'V') + (t + 1)),
      muted: tr && typeof tr.isMuted === 'function' ? !!tr.isMuted() : false,
      locked: tr && typeof tr.isLocked === 'function' ? !!tr.isLocked() : false,
      clips: clips
    };
    if (tr && typeof tr.isSolo === 'function') {
      try {
        trackSnap.solo = !!tr.isSolo();
      } catch (ignoreSolo) {}
    }
    out.push(trackSnap);
  }
  return out;
};

TX.handlers['sequence.active'] = function () {
  var proj = TX.requireProject();
  if (!proj.activeSequence) {
    return null;
  }
  return TX.sequenceSummary(proj.activeSequence, proj.activeSequence.sequenceID);
};

TX.handlers['sequence.snapshot'] = function (params) {
  var opts = params || {};
  var seq = TX.findSequence(opts.sequenceId);
  var proj = TX.requireProject();
  var activeId = proj.activeSequence ? proj.activeSequence.sequenceID : '';
  var summary = TX.sequenceSummary(seq, activeId);
  var settings = null;
  try {
    settings = seq.getSettings ? seq.getSettings() : null;
  } catch (ignore) {}
  var tpf = seq.timebase ? String(seq.timebase) : '10160640000';
  var dropFrame = settings && settings.videoDisplayFormat === 102 ? true : false;
  var playhead = '0';
  try {
    if (typeof seq.getPlayerPosition === 'function') {
      playhead = TX.toTickString(seq.getPlayerPosition());
    }
  } catch (ignore1) {}
  var inOut = TX.readInOut(seq);
  var par = settings && settings.videoPixelAspectRatio ? Number(settings.videoPixelAspectRatio) : 1;
  if (!isFinite(par) || par <= 0) {
    par = 1;
  }
  var seqByItemNodeId = TX.buildSeqByItemNodeId(proj);

  var snap = {
    sequence: {
      sequenceId: summary.sequenceId,
      name: summary.name,
      durationTicks: summary.durationTicks,
      fps: summary.fps,
      width: summary.width,
      height: summary.height,
      isActive: summary.isActive,
      frameRate: {
        ticksPerFrame: tpf,
        fps: summary.fps,
        dropFrame: dropFrame
      },
      pixelAspect: par,
      audioSampleRate: TX.readAudioSampleRate(settings),
      zeroPointTicks: seq.zeroPoint ? TX.toTickString(seq.zeroPoint) : '0',
      endTicks: summary.durationTicks
    },
    videoTracks: TX.serializeTracks(seq, 'video', opts, seqByItemNodeId),
    audioTracks: TX.serializeTracks(seq, 'audio', opts, seqByItemNodeId),
    playheadTicks: playhead,
    inOut: inOut
  };

  if (opts.markers) {
    snap.markers = TX.handlers['marker.list']({ sequenceId: summary.sequenceId });
  }
  return snap;
};

TX.handlers['sequence.clone'] = function (params) {
  var proj = TX.requireProject();
  var seq = TX.findSequence(params && params.sequenceId);
  var suffix = (params && params.nameSuffix) || ' (Texther Copy)';
  if (typeof seq.clone !== 'function') {
    throw TX.err('UNSUPPORTED', 'Sequence.clone is not available');
  }
  var beforeIds = {};
  if (proj.sequences) {
    for (var i = 0; i < proj.sequences.numSequences; i++) {
      var existing = proj.sequences[i];
      if (existing) {
        beforeIds[String(existing.sequenceID)] = true;
      }
    }
  }
  var res = seq.clone();
  if (!res) {
    throw TX.err('DOM_ERROR', 'Sequence.clone failed');
  }
  var cloned = null;
  if (typeof res === 'object' && res.sequenceID) {
    cloned = res;
  } else if (proj.sequences) {
    for (var j = 0; j < proj.sequences.numSequences; j++) {
      var cand = proj.sequences[j];
      if (cand && !beforeIds[String(cand.sequenceID)]) {
        cloned = cand;
        break;
      }
    }
  }
  if (!cloned) {
    throw TX.err('DOM_ERROR', 'Cloned sequence not found after Sequence.clone()');
  }
  if (suffix) {
    cloned.name = String(seq.name) + String(suffix);
  }
  var activeId = proj.activeSequence ? proj.activeSequence.sequenceID : '';
  return TX.sequenceSummary(cloned, activeId);
};

TX.handlers['sequence.open'] = function (params) {
  var proj = TX.requireProject();
  var seq = TX.findSequence(params && params.sequenceId);
  if (typeof proj.openSequence === 'function') {
    proj.openSequence(seq.sequenceID);
  } else {
    proj.activeSequence = seq;
  }
  return null;
};

TX.handlers['sequence.playhead.get'] = function () {
  var seq = TX.findSequence();
  return TX.toTickString(seq.getPlayerPosition());
};

TX.handlers['sequence.playhead.set'] = function (params) {
  if (!params || params.ticks === undefined) {
    throw TX.err('BAD_PARAMS', 'ticks is required');
  }
  var seq = TX.findSequence();
  seq.setPlayerPosition(String(params.ticks));
  return null;
};

TX.handlers['sequence.inOut.get'] = function (params) {
  var seq = TX.findSequence(params && params.sequenceId);
  return TX.readInOut(seq);
};

TX.handlers['sequence.exportFramePng'] = function (params) {
  if (!params || !params.path || params.ticks === undefined) {
    throw TX.err('BAD_PARAMS', 'ticks and path are required');
  }
  if (!TX.enableQE()) {
    throw TX.err('QE_UNAVAILABLE', 'QE DOM is unavailable for exportFramePNG');
  }
  var seq = TX.findSequence(params.sequenceId);
  TX.ensureActiveSequence(seq);
  var prevPos = TX.toTickString(seq.getPlayerPosition());
  try {
    var qseq = qe.project.getActiveSequence();
    if (!qseq || typeof qseq.exportFramePNG !== 'function') {
      throw TX.err('UNSUPPORTED', 'qe.project.getActiveSequence().exportFramePNG is unavailable');
    }
    var tc = TX.qeTimecodeAt(seq, qseq, String(params.ticks));
    var outFile = typeof File !== 'undefined' ? new File(String(params.path)) : null;
    var nativePath = outFile && outFile.fsName ? String(outFile.fsName) : String(params.path);
    try {
      if (outFile && outFile.parent && !outFile.parent.exists && typeof outFile.parent.create === 'function') {
        outFile.parent.create();
      }
    } catch (ignoreMkdir) {}
    qseq.exportFramePNG(tc, nativePath);
    var actualPath = nativePath;
    if (typeof File !== 'undefined') {
      var checkFile = new File(nativePath);
      if (!checkFile.exists) {
        var altFile = new File(nativePath + '.png');
        if (altFile.exists) {
          actualPath = altFile.fsName ? String(altFile.fsName) : nativePath + '.png';
        } else {
          throw TX.err('DOM_ERROR', 'exportFramePNG did not create output file: ' + nativePath);
        }
      }
    }
    var settings = seq.getSettings ? seq.getSettings() : null;
    return {
      path: actualPath,
      width: settings && settings.videoFrameWidth ? Number(settings.videoFrameWidth) : 1920,
      height: settings && settings.videoFrameHeight ? Number(settings.videoFrameHeight) : 1080
    };
  } finally {
    try {
      seq.setPlayerPosition(prevPos);
    } catch (ignore) {}
  }
};

TX.handlers['sequence.addTracks'] = function (params) {
  if (!TX.enableQE()) {
    throw TX.err('QE_UNAVAILABLE', 'QE DOM is unavailable for addTracks');
  }
  var seq = TX.findSequence(params && params.sequenceId);
  TX.ensureActiveSequence(seq);
  var qseq = qe.project.getActiveSequence();
  if (!qseq || typeof qseq.addTracks !== 'function') {
    throw TX.err('UNSUPPORTED', 'addTracks is unavailable');
  }
  var v = Number((params && params.video) || 0);
  var a = Number((params && params.audio) || 0);
  var vInsertAfter = seq.videoTracks ? seq.videoTracks.numTracks : 0;
  var aInsertAfter = seq.audioTracks ? seq.audioTracks.numTracks : 0;
  /* QE signature: addTracks(numVideo, videoInsertAfterIdx, numAudio, audioTrackType [1=Stereo], audioInsertAfterIdx) */
  qseq.addTracks(v, vInsertAfter, a, 1, aInsertAfter);
  return null;
};

TX.handlers['sequence.selection'] = function (params) {
  var seq = TX.findSequence(params && params.sequenceId);
  var out = [];
  var lists = [
    { type: 'video', tracks: seq.videoTracks },
    { type: 'audio', tracks: seq.audioTracks }
  ];
  for (var k = 0; k < lists.length; k++) {
    var list = lists[k].tracks;
    if (!list) {
      continue;
    }
    for (var t = 0; t < list.numTracks; t++) {
      var tr = list[t];
      if (!tr || !tr.clips) {
        continue;
      }
      for (var c = 0; c < tr.clips.numItems; c++) {
        var cl = tr.clips[c];
        if (cl && typeof cl.isSelected === 'function' && cl.isSelected()) {
          out.push({
            sequenceId: String(seq.sequenceID),
            trackType: lists[k].type,
            trackIndex: t,
            clipIndex: c,
            nodeId: String(cl.nodeId)
          });
        }
      }
    }
  }
  return out;
};

TX.handlers['sequence.setSelection'] = function (params) {
  var clips = (params && params.clips) || [];
  var seqId = params && params.sequenceId ? params.sequenceId : clips.length > 0 && clips[0] && clips[0].sequenceId ? clips[0].sequenceId : undefined;
  var seq = TX.findSequence(seqId);
  var wanted = {};
  var i;
  for (i = 0; i < clips.length; i++) {
    if (clips[i] && clips[i].nodeId) {
      wanted[String(clips[i].nodeId)] = true;
    }
  }
  var allClips = [];
  var lists = [seq.videoTracks, seq.audioTracks];
  for (var k = 0; k < lists.length; k++) {
    var list = lists[k];
    if (!list) {
      continue;
    }
    for (var t = 0; t < list.numTracks; t++) {
      var tr = list[t];
      if (!tr || !tr.clips) {
        continue;
      }
      for (var c = 0; c < tr.clips.numItems; c++) {
        var cl = tr.clips[c];
        if (cl && typeof cl.setSelected === 'function') {
          allClips.push(cl);
        }
      }
    }
  }
  for (var idx = 0; idx < allClips.length; idx++) {
    var isLast = idx === allClips.length - 1;
    allClips[idx].setSelected(!!wanted[String(allClips[idx].nodeId)], isLast);
  }
  return null;
};
