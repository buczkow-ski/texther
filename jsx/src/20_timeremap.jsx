/* spec: ARCHITECTURE §3.4 — timeRemap.* handlers (probe-gated, clip source time) */
TX.findTimeRemapParam = function (clip) {
  if (!clip || !clip.components) {
    return null;
  }
  for (var i = 0; i < clip.components.numItems; i++) {
    var comp = clip.components[i];
    if (!comp) {
      continue;
    }
    if (comp.matchName === 'AE.ADBE TimeRemapping' || comp.displayName === 'Time Remapping') {
      if (comp.properties && comp.properties.numItems > 0) {
        return comp.properties[0];
      }
    }
  }
  return null;
};

TX.handlers['timeRemap.read'] = function (params) {
  if (!params || !params.clip) {
    throw TX.err('BAD_PARAMS', 'clip ref is required');
  }
  var r = TX.resolveClip(params.clip);
  var p = TX.findTimeRemapParam(r.clip);
  if (!p) {
    return null;
  }
  var tv = false;
  try {
    tv = typeof p.isTimeVarying === 'function' ? !!p.isTimeVarying() : false;
  } catch (ignoreTv) {}
  var keys = [];
  if (tv && typeof p.getKeys === 'function') {
    var rawKeys = null;
    try {
      rawKeys = p.getKeys() || [];
    } catch (ignoreKeys) {
      rawKeys = [];
    }
    for (var i = 0; i < rawKeys.length; i++) {
      try {
        var val = typeof p.getValueAtKey === 'function' ? p.getValueAtKey(rawKeys[i]) : 0;
        keys.push({
          ticks: TX.clipTimeToTimelineTicks(r.clip, rawKeys[i]),
          sourceSec: Number(val)
        });
      } catch (ignoreKey) {}
    }
  }
  return {
    clip: params.clip,
    enabled: tv,
    keys: keys
  };
};

TX.handlers['timeRemap.write'] = function (params) {
  if (!params || !params.clip || !params.keys) {
    throw TX.err('BAD_PARAMS', 'clip and keys are required');
  }
  var r = TX.resolveClip(params.clip);
  TX.assertTrackUnlocked(r.track);
  var p = TX.findTimeRemapParam(r.clip);
  if (!p || typeof p.addKey !== 'function') {
    throw TX.err('UNSUPPORTED', 'Time Remapping keyframes are not writable on this clip');
  }
  var wasTv = false;
  try {
    wasTv = typeof p.isTimeVarying === 'function' && !!p.isTimeVarying();
  } catch (ignoreTv) {}
  if (typeof p.setTimeVarying === 'function' && !wasTv) {
    p.setTimeVarying(true);
    TX.clearAutoKeys(p);
  }
  if (params.replaceRange && typeof p.removeKeyRange === 'function') {
    p.removeKeyRange(
      TX.timelineToClipTime(r.clip, params.replaceRange[0]),
      TX.timelineToClipTime(r.clip, params.replaceRange[1])
    );
  }
  for (var i = 0; i < params.keys.length; i++) {
    var k = params.keys[i];
    var isLast = i === params.keys.length - 1;
    var t = TX.timelineToClipTime(r.clip, k.ticks);
    p.addKey(t);
    if (typeof p.setValueAtKey === 'function') {
      /* Prefer canonical sourceSec (seconds); only fall back to speed if sourceSec is omitted */
      var val = k.sourceSec !== undefined ? Number(k.sourceSec) : Number(k.speed || 0);
      p.setValueAtKey(t, val, isLast);
    }
  }
  return null;
};
