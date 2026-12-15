/* spec: ARCHITECTURE §9 — TX.caps() capability probe (never throws, never mutates project) */
TX.caps = function () {
  var caps = {
    premiereVersion: '0.0.0',
    qe: false,
    exportFramePng: false,
    razor: false,
    trackItemDisabled: false,
    trackIsSolo: false,
    captionsCreate: false,
    captionsRead: false,
    captionsRemove: false,
    mogrtImport: false,
    timeRemap: 'none',
    interpolationTypes: false,
    bezierHandles: false,
    effectMatchNames: false,
    externalObject: false,
    probedAt: TX.nowIso()
  };

  try {
    if (typeof app !== 'undefined' && app) {
      caps.premiereVersion = String(app.version || '25.0.0');
    }
  } catch (e1) {}

  try {
    caps.qe = TX.enableQE();
    if (caps.qe && qe.project && typeof qe.project.getActiveSequence === 'function') {
      var qseq = qe.project.getActiveSequence();
      if (qseq) {
        caps.exportFramePng = typeof qseq.exportFramePNG === 'function';
        caps.razor = typeof qseq.razor === 'function';
        if (!caps.razor && typeof qseq.getVideoTrackAt === 'function') {
          var qt = qseq.getVideoTrackAt(0);
          if (qt && typeof qt.razor === 'function') {
            caps.razor = true;
          }
        }
      }
    }
  } catch (e2) {}

  try {
    if (typeof app !== 'undefined' && app.project && app.project.activeSequence) {
      var seq = app.project.activeSequence;
      caps.captionsCreate = typeof seq.createCaptionTrack === 'function';
      caps.captionsRemove = typeof seq.removeCaptionTrack === 'function';
      caps.mogrtImport = typeof seq.importMGT === 'function';
      if (seq.captionTracks || typeof seq.getCaptions === 'function') {
        caps.captionsRead = true;
      }
      if (seq.audioTracks && seq.audioTracks.numTracks > 0) {
        var at0 = seq.audioTracks[0];
        if (at0 && typeof at0.isSolo === 'function') {
          caps.trackIsSolo = true;
        }
      }
      if (seq.videoTracks && seq.videoTracks.numTracks > 0) {
        var scanned = 0;
        for (var t = 0; t < seq.videoTracks.numTracks && scanned < 16; t++) {
          var vt = seq.videoTracks[t];
          if (!vt || !vt.clips || vt.clips.numItems === 0) {
            continue;
          }
          for (var ci = 0; ci < vt.clips.numItems && scanned < 16; ci++) {
            var clip = vt.clips[ci];
            if (!clip) {
              continue;
            }
            scanned++;
            try {
              if (clip.disabled !== undefined) {
                caps.trackItemDisabled = true;
              }
            } catch (ignoreDis) {}
            if (clip.components) {
              for (var c = 0; c < clip.components.numItems; c++) {
                var comp = clip.components[c];
                if (!comp) {
                  continue;
                }
                if (comp.matchName && String(comp.matchName).length > 0) {
                  caps.effectMatchNames = true;
                }
                if (comp.matchName === 'AE.ADBE TimeRemapping' || comp.displayName === 'Time Remapping') {
                  if (comp.properties && comp.properties.numItems > 0 && caps.timeRemap === 'none') {
                    caps.timeRemap = 'readonly';
                  }
                }
                if (comp.properties && comp.properties.numItems > 0) {
                  var p0 = comp.properties[0];
                  if (p0 && typeof p0.setInterpolationTypeAtKey === 'function') {
                    caps.interpolationTypes = true;
                  }
                }
              }
            }
            if (caps.trackItemDisabled && caps.effectMatchNames && caps.timeRemap !== 'none' && caps.interpolationTypes) {
              break;
            }
          }
          if (caps.trackItemDisabled && caps.effectMatchNames && caps.timeRemap !== 'none' && caps.interpolationTypes) {
            break;
          }
        }
      }
    }
  } catch (e3) {}

  try {
    if (TX.nativeLib) {
      caps.externalObject = true;
    }
  } catch (e4) {}

  return caps;
};

TX.handlers['app.caps'] = function () {
  return TX.caps();
};

TX.handlers['app.info'] = function () {
  var osStr = typeof $ !== 'undefined' && $.os ? String($.os) : 'Windows';
  var isMac = osStr.toLowerCase().indexOf('mac') !== -1;
  var ver = typeof app !== 'undefined' && app && app.version ? String(app.version) : '25.0.0';
  var build = typeof app !== 'undefined' && app && app.build ? String(app.build) : '0';
  var locale = typeof app !== 'undefined' && app && app.locale ? String(app.locale) : 'en_US';
  return {
    version: ver,
    build: build,
    os: isMac ? 'mac' : 'win',
    locale: locale
  };
};
