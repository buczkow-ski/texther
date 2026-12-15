/* spec: ARCHITECTURE §3.4 — mogrt.* handlers */
TX.prepareMogrtValue = function (target, newVal) {
  if (typeof newVal !== 'string' || !target || typeof target.getValue !== 'function') {
    return newVal;
  }
  var curVal = null;
  try {
    curVal = target.getValue();
  } catch (ignoreRead) {
    return newVal;
  }
  if (typeof curVal === 'string' && curVal.length > 1 && curVal.charAt(0) === '{') {
    try {
      var parsed = JSON.parse(curVal);
      if (parsed && typeof parsed === 'object' && parsed.textEditValue !== undefined) {
        parsed.textEditValue = newVal;
        if (
          parsed.fontTextRunLength &&
          Object.prototype.toString.call(parsed.fontTextRunLength) === '[object Array]' &&
          parsed.fontTextRunLength.length > 0
        ) {
          parsed.fontTextRunLength = [newVal.length];
        }
        return JSON.stringify(parsed);
      }
    } catch (ignoreJson) {}
  }
  return newVal;
};

TX.handlers['mogrt.import'] = function (params) {
  if (!params || !params.path || params.startTicks === undefined) {
    throw TX.err('BAD_PARAMS', 'path and startTicks are required');
  }
  var seq = TX.findSequence(params.sequenceId);
  if (typeof seq.importMGT !== 'function') {
    throw TX.err('UNSUPPORTED', 'Sequence.importMGT is not available');
  }
  var vTrack = Number(params.videoTrack || 0);
  var aTrack = Number(params.audioTrack || 0);
  if (seq.videoTracks && vTrack >= 0 && vTrack < seq.videoTracks.numTracks) {
    TX.assertTrackUnlocked(seq.videoTracks[vTrack], 'video[' + vTrack + ']');
  }
  var nativePath = TX.toNativePath(params.path);
  var clip = seq.importMGT(nativePath, String(params.startTicks), vTrack, aTrack);
  if (!clip) {
    throw TX.err('DOM_ERROR', 'Failed to import MOGRT: ' + params.path);
  }
  if (params.durationTicks) {
    var actualStart = TX.toTickString(clip.start);
    clip.end = TX.makeTime(TX.addPosTicks(actualStart, params.durationTicks));
  }
  var clipIndex = 0;
  if (seq.videoTracks && vTrack >= 0 && vTrack < seq.videoTracks.numTracks) {
    var tr = seq.videoTracks[vTrack];
    if (tr && tr.clips) {
      for (var ci = tr.clips.numItems - 1; ci >= 0; ci--) {
        var cand = tr.clips[ci];
        if (cand === clip || (cand && String(cand.nodeId) === String(clip.nodeId))) {
          clipIndex = ci;
          break;
        }
      }
    }
  }
  return {
    sequenceId: String(seq.sequenceID),
    trackType: 'video',
    trackIndex: vTrack,
    clipIndex: clipIndex,
    nodeId: String(clip.nodeId)
  };
};

TX.handlers['mogrt.params'] = function (params) {
  if (!params || !params.clip) {
    throw TX.err('BAD_PARAMS', 'clip ref is required');
  }
  var r = TX.resolveClip(params.clip);
  var mgtComp = typeof r.clip.getMGTComponent === 'function' ? r.clip.getMGTComponent() : null;
  if (!mgtComp || !mgtComp.properties) {
    return [];
  }
  var out = [];
  for (var i = 0; i < mgtComp.properties.numItems; i++) {
    var p = mgtComp.properties[i];
    if (!p) {
      continue;
    }
    var val = null;
    try {
      val = typeof p.getValue === 'function' ? TX.safeCloneValue(p.getValue()) : '';
    } catch (ignoreVal) {
      val = null;
    }
    var ptype = 'unknown';
    if (typeof val === 'string') {
      ptype = 'text';
    } else if (typeof val === 'number') {
      ptype = 'number';
    } else if (typeof val === 'boolean') {
      ptype = 'boolean';
    } else if (val && Object.prototype.toString.call(val) === '[object Array]' && val.length === 2) {
      ptype = 'point';
    } else if (val && Object.prototype.toString.call(val) === '[object Array]' && val.length >= 3) {
      ptype = 'color';
    }
    var disp = '';
    var nm = '';
    try {
      disp = String(p.displayName || '');
      nm = String(p.displayName || p.name || '');
    } catch (ignoreNm) {}
    out.push({
      name: nm,
      displayName: disp,
      type: ptype,
      value: val
    });
  }
  return out;
};

TX.handlers['mogrt.setParams'] = function (params) {
  if (!params || !params.clip || !params.values) {
    throw TX.err('BAD_PARAMS', 'clip and values are required');
  }
  var r = TX.resolveClip(params.clip);
  TX.assertTrackUnlocked(r.track);
  var mgtComp = typeof r.clip.getMGTComponent === 'function' ? r.clip.getMGTComponent() : null;
  if (!mgtComp || !mgtComp.properties) {
    throw TX.err('NOT_FOUND', 'Clip is not an editable MOGRT');
  }
  for (var i = 0; i < params.values.length; i++) {
    var v = params.values[i];
    var isLast = i === params.values.length - 1;
    var target = null;
    for (var j = 0; j < mgtComp.properties.numItems; j++) {
      var cand = mgtComp.properties[j];
      if (cand && (cand.displayName === v.name || cand.name === v.name)) {
        target = cand;
        break;
      }
    }
    if (!target) {
      continue;
    }
    var writeVal = TX.prepareMogrtValue(target, v.value);
    if (v.atTicks !== undefined) {
      var t = TX.timelineToClipTime(r.clip, v.atTicks);
      var wasTv = false;
      try {
        wasTv = typeof target.isTimeVarying === 'function' && !!target.isTimeVarying();
      } catch (ignoreTv) {}
      if (typeof target.setTimeVarying === 'function' && !wasTv) {
        target.setTimeVarying(true);
        TX.clearAutoKeys(target);
      }
      if (typeof target.addKey === 'function') {
        target.addKey(t);
      }
      if (typeof target.setValueAtKey === 'function') {
        target.setValueAtKey(t, writeVal, isLast);
      }
    } else if (typeof target.setValue === 'function') {
      target.setValue(writeVal, isLast);
    }
  }
  return null;
};
