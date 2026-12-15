/* spec: ARCHITECTURE §3.4 — param.* handlers (keyframes + interpolation in clip source time) */
TX.INTERP_MAP = {
  linear: 0,
  hold: 4,
  bezier: 5,
  time: 6,
  timeTransitionStart: 7,
  timeTransitionEnd: 8
};

/* Remove stray auto-inserted keyframes created by Premiere when toggling setTimeVarying(true). */
TX.clearAutoKeys = function (p) {
  try {
    if (!p || typeof p.getKeys !== 'function') {
      return;
    }
    var autoKeys = p.getKeys();
    if (!autoKeys || autoKeys.length === 0) {
      return;
    }
    if (typeof p.removeKey === 'function') {
      for (var a = autoKeys.length - 1; a >= 0; a--) {
        try {
          p.removeKey(autoKeys[a]);
        } catch (ignoreRm) {}
      }
    } else if (typeof p.removeKeyRange === 'function') {
      var lo = autoKeys[0];
      var hi = autoKeys[autoKeys.length - 1];
      for (var b = 1; b < autoKeys.length; b++) {
        if (TX.cmpTicks(TX.toTickString(autoKeys[b]), TX.toTickString(lo)) < 0) {
          lo = autoKeys[b];
        }
        if (TX.cmpTicks(TX.toTickString(autoKeys[b]), TX.toTickString(hi)) > 0) {
          hi = autoKeys[b];
        }
      }
      p.removeKeyRange(lo, hi);
    }
  } catch (ignoreAuto) {}
};

TX.handlers['param.read'] = function (params) {
  if (!params || !params.params) {
    throw TX.err('BAD_PARAMS', 'params array is required');
  }
  var out = [];
  for (var i = 0; i < params.params.length; i++) {
    var pref = params.params[i];
    var rp = TX.resolveParam(pref);
    var p = rp.param;
    var clip = rp.resolved.clip;
    var tv = false;
    try {
      if (typeof p.isTimeVarying === 'function') {
        tv = !!p.isTimeVarying();
      }
    } catch (ignoreTv) {}
    var val = null;
    try {
      if (typeof p.getValue === 'function') {
        val = TX.safeCloneValue(p.getValue());
      }
    } catch (ignoreVal) {
      val = null;
    }
    var keys = [];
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
            var kv = val;
            if (typeof p.getValueAtKey === 'function') {
              kv = TX.safeCloneValue(p.getValueAtKey(rawKeys[k]));
            }
            keys.push({
              ticks: TX.clipTimeToTimelineTicks(clip, rawKeys[k]),
              value: kv
            });
          } catch (ignoreKey) {}
        }
      }
    }
    out.push({
      param: pref,
      timeVarying: tv,
      value: val,
      keys: keys
    });
  }
  return out;
};

TX.handlers['param.write'] = function (params) {
  if (!params || !params.ops) {
    throw TX.err('BAD_PARAMS', 'ops array is required');
  }
  var applied = 0;
  for (var i = 0; i < params.ops.length; i++) {
    var op = params.ops[i];
    var rp = TX.resolveParam(op.param);
    TX.assertTrackUnlocked(rp.resolved.track);
    var p = rp.param;
    var clip = rp.resolved.clip;
    if (op.op === 'setTimeVarying') {
      if (typeof p.setTimeVarying === 'function') {
        p.setTimeVarying(!!op.on);
      }
      applied++;
    } else if (op.op === 'setStatic') {
      var isTvStatic = false;
      try {
        isTvStatic = typeof p.isTimeVarying === 'function' && !!p.isTimeVarying();
      } catch (ignoreTvS) {}
      if (typeof p.setTimeVarying === 'function' && isTvStatic) {
        p.setTimeVarying(false);
      }
      if (typeof p.setValue === 'function') {
        p.setValue(op.value, true);
      }
      applied++;
    } else if (op.op === 'setKeys') {
      var wasTv = false;
      try {
        wasTv = typeof p.isTimeVarying === 'function' && !!p.isTimeVarying();
      } catch (ignoreWasTv) {}
      if (typeof p.setTimeVarying === 'function' && !wasTv) {
        p.setTimeVarying(true);
        TX.clearAutoKeys(p);
      }
      if (op.clearRange && typeof p.removeKeyRange === 'function') {
        try {
          p.removeKeyRange(
            TX.timelineToClipTime(clip, op.clearRange[0]),
            TX.timelineToClipTime(clip, op.clearRange[1])
          );
        } catch (ignoreClearRange) {}
      }
      var ks = op.keys || [];
      for (var j = 0; j < ks.length; j++) {
        var kw = ks[j];
        var isLast = j === ks.length - 1;
        var kt = TX.timelineToClipTime(clip, kw.ticks);
        if (typeof p.addKey === 'function') {
          p.addKey(kt);
        }
        if (typeof p.setValueAtKey === 'function') {
          p.setValueAtKey(kt, kw.value, isLast);
        }
        if (kw.interp && typeof p.setInterpolationTypeAtKey === 'function') {
          var code = TX.INTERP_MAP[kw.interp];
          if (code !== undefined) {
            p.setInterpolationTypeAtKey(kt, code, isLast);
          }
        }
        applied++;
      }
    }
  }
  return { applied: applied };
};

TX.handlers['param.clearKeys'] = function (params) {
  if (!params || !params.params) {
    throw TX.err('BAD_PARAMS', 'params array is required');
  }
  for (var i = 0; i < params.params.length; i++) {
    var rp = TX.resolveParam(params.params[i]);
    TX.assertTrackUnlocked(rp.resolved.track);
    var p = rp.param;
    var clip = rp.resolved.clip;
    if (params.rangeTicks && typeof p.removeKeyRange === 'function') {
      p.removeKeyRange(
        TX.timelineToClipTime(clip, params.rangeTicks[0]),
        TX.timelineToClipTime(clip, params.rangeTicks[1])
      );
    } else if (typeof p.setTimeVarying === 'function') {
      p.setTimeVarying(false);
    }
  }
  return null;
};
