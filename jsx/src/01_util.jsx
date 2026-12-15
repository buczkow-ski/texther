/* spec: ARCHITECTURE §3.1, §3.2, §3.5 — error builder, exact decimal-string tick math, time conversion */
TX.err = function (code, message, detail) {
  var e = new Error(message || code);
  e.txCode = code;
  if (detail !== undefined) {
    e.txDetail = String(detail);
  }
  return e;
};

TX.log = function (msg) {
  try {
    if (typeof $ !== 'undefined' && $.writeln) {
      $.writeln('[Texther] ' + String(msg));
    }
  } catch (ignore) {}
};

TX.trimStr = function (s) {
  var str = String(s);
  var start = 0;
  var end = str.length;
  while (start < end && str.charCodeAt(start) <= 32) {
    start++;
  }
  while (end > start && str.charCodeAt(end - 1) <= 32) {
    end--;
  }
  return str.slice(start, end);
};

TX.isPosDigits = function (s) {
  if (!s || s.length === 0) {
    return false;
  }
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 48 || c > 57) {
      return false;
    }
  }
  return true;
};

TX.isSignedDigits = function (s) {
  if (!s || s.length === 0) {
    return false;
  }
  var start = s.charAt(0) === '-' ? 1 : 0;
  if (start >= s.length) {
    return false;
  }
  for (var i = start; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 48 || c > 57) {
      return false;
    }
  }
  return true;
};

TX.stripLeadingZeros = function (digits) {
  var i = 0;
  while (i < digits.length - 1 && digits.charCodeAt(i) === 48) {
    i++;
  }
  return digits.slice(i) || '0';
};

TX.numberToIntString = function (n) {
  if (typeof n !== 'number' || !isFinite(n)) {
    return null;
  }
  var r = Math.round(n);
  if (Math.abs(r) >= 1e20) {
    return null;
  }
  var out = r.toFixed(0);
  return TX.isSignedDigits(out) ? out : null;
};

TX.tryToTickString = function (val) {
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val === 'number') {
    return TX.numberToIntString(val);
  }
  if (typeof val === 'object') {
    try {
      if (val.ticks !== undefined && val.ticks !== null) {
        var ts = TX.trimStr(val.ticks);
        if (TX.isSignedDigits(ts)) {
          return ts;
        }
      }
    } catch (ignoreTicks) {}
    try {
      if (typeof val.secs === 'number' && isFinite(val.secs)) {
        return TX.numberToIntString(val.secs * TX.TICKS_PER_SECOND);
      }
    } catch (ignoreSecs) {}
    try {
      if (typeof val.seconds === 'number' && isFinite(val.seconds)) {
        return TX.numberToIntString(val.seconds * TX.TICKS_PER_SECOND);
      }
    } catch (ignoreSeconds) {}
    return null;
  }
  var s = TX.trimStr(val);
  if (TX.isSignedDigits(s)) {
    return s;
  }
  if (s !== '') {
    var n = Number(s);
    return TX.numberToIntString(n);
  }
  return null;
};

TX.toTickString = function (val) {
  var parsed = TX.tryToTickString(val);
  return parsed !== null ? parsed : '0';
};

TX.validatePosTicks = function (val) {
  var s = TX.trimStr(val);
  if (!TX.isPosDigits(s)) {
    throw TX.err('BAD_PARAMS', 'Invalid non-negative tick string (type=' + typeof val + '): ' + String(val));
  }
  return TX.stripLeadingZeros(s);
};

TX.validateSignedTicks = function (val) {
  var s = TX.trimStr(val);
  if (!TX.isSignedDigits(s)) {
    throw TX.err('BAD_PARAMS', 'Invalid signed tick string (type=' + typeof val + '): ' + String(val));
  }
  var neg = s.charAt(0) === '-';
  var mag = TX.stripLeadingZeros(neg ? s.slice(1) : s);
  return neg && mag !== '0' ? '-' + mag : mag;
};

/* Compare two non-negative or signed integer decimal tick strings without float precision loss. */
TX.cmpTicks = function (a, b) {
  var sa = TX.trimStr(a);
  var sb = TX.trimStr(b);
  var negA = sa.charAt(0) === '-';
  var negB = sb.charAt(0) === '-';
  if (negA && !negB) {
    return -1;
  }
  if (!negA && negB) {
    return 1;
  }
  if (negA) {
    sa = sa.slice(1);
    sb = sb.slice(1);
  }
  sa = TX.stripLeadingZeros(sa);
  sb = TX.stripLeadingZeros(sb);
  var res = 0;
  if (sa.length !== sb.length) {
    res = sa.length < sb.length ? -1 : 1;
  } else if (sa !== sb) {
    res = sa < sb ? -1 : 1;
  }
  return negA ? -res : res;
};

/* Add two non-negative decimal integer strings exactly. */
TX.addPosTicks = function (a, b) {
  var sa = TX.validatePosTicks(a);
  var sb = TX.validatePosTicks(b);
  var i = sa.length - 1;
  var j = sb.length - 1;
  var carry = 0;
  var out = [];
  while (i >= 0 || j >= 0 || carry > 0) {
    var da = i >= 0 ? sa.charCodeAt(i) - 48 : 0;
    var db = j >= 0 ? sb.charCodeAt(j) - 48 : 0;
    var sum = da + db + carry;
    out.push(String(sum % 10));
    carry = Math.floor(sum / 10);
    i--;
    j--;
  }
  out.reverse();
  return out.join('');
};

/* Subtract non-negative b from a (clamped at 0 if a <= b) exactly. */
TX.subPosTicks = function (a, b) {
  var sa = TX.validatePosTicks(a);
  var sb = TX.validatePosTicks(b);
  if (TX.cmpTicks(sa, sb) <= 0) {
    return '0';
  }
  var i = sa.length - 1;
  var j = sb.length - 1;
  var borrow = 0;
  var out = [];
  while (i >= 0) {
    var da = sa.charCodeAt(i) - 48 - borrow;
    var db = j >= 0 ? sb.charCodeAt(j) - 48 : 0;
    if (da < db) {
      da += 10;
      borrow = 1;
    } else {
      borrow = 0;
    }
    out.push(String(da - db));
    i--;
    j--;
  }
  out.reverse();
  return TX.stripLeadingZeros(out.join(''));
};

/* Signed exact decimal integer tick addition. */
TX.addTicks = function (a, b) {
  var sa = TX.validateSignedTicks(a);
  var sb = TX.validateSignedTicks(b);
  var negA = sa.charAt(0) === '-';
  var negB = sb.charAt(0) === '-';
  var magA = negA ? sa.slice(1) : sa;
  var magB = negB ? sb.slice(1) : sb;
  if (negA === negB) {
    var sum = TX.addPosTicks(magA, magB);
    return negA && sum !== '0' ? '-' + sum : sum;
  }
  var cmp = TX.cmpTicks(magA, magB);
  if (cmp === 0) {
    return '0';
  }
  if (cmp > 0) {
    var d1 = TX.subPosTicks(magA, magB);
    return negA && d1 !== '0' ? '-' + d1 : d1;
  }
  var d2 = TX.subPosTicks(magB, magA);
  return negB && d2 !== '0' ? '-' + d2 : d2;
};

/* Signed exact decimal integer tick subtraction (a - b). */
TX.subTicks = function (a, b) {
  var sb = TX.validateSignedTicks(b);
  var negB = sb === '0' ? '0' : sb.charAt(0) === '-' ? sb.slice(1) : '-' + sb;
  return TX.addTicks(a, negB);
};

/* Exact non-negative |a - b|. */
TX.absDiffTicks = function (a, b) {
  var diff = TX.subTicks(a, b);
  return diff.charAt(0) === '-' ? diff.slice(1) : diff;
};

TX.makeTime = function (ticksStr) {
  var t = new Time();
  var s = String(ticksStr);
  if (s.charAt(0) === '-') {
    t.seconds = Number(s) / TX.TICKS_PER_SECOND;
    try {
      t.ticks = s;
      if (Number(t.seconds) >= 0 && Number(s) < 0) {
        t.seconds = Number(s) / TX.TICKS_PER_SECOND;
      }
    } catch (ignoreNeg) {}
  } else {
    t.ticks = s;
  }
  return t;
};

TX.ticksToSeconds = function (ticksStr) {
  return Number(String(ticksStr)) / TX.TICKS_PER_SECOND;
};

TX.toNativePath = function (p) {
  var s = String(p || '');
  if (!s) {
    return s;
  }
  try {
    if (typeof File !== 'undefined') {
      var f = new File(s);
      if (f && f.fsName) {
        return String(f.fsName);
      }
    }
  } catch (ignore) {}
  return s;
};

TX.normPathKey = function (p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .toLowerCase();
};

/* Coerce arbitrary Premiere host values into ES3 JSON-safe primitives/arrays/plain objects. */
TX.safeCloneValue = function (val, depth) {
  var d = depth || 0;
  if (val === undefined || val === null) {
    return null;
  }
  var t = typeof val;
  if (t === 'string' || t === 'boolean') {
    return val;
  }
  if (t === 'number') {
    return isFinite(val) ? val : null;
  }
  if (t === 'function' || d > 6) {
    return null;
  }
  if (t === 'object') {
    var tag = '';
    try {
      tag = Object.prototype.toString.call(val);
    } catch (ignoreTag) {}
    if (tag === '[object Array]') {
      var arr = [];
      for (var i = 0; i < val.length; i++) {
        try {
          arr.push(TX.safeCloneValue(val[i], d + 1));
        } catch (ignoreIdx) {
          arr.push(null);
        }
      }
      return arr;
    }
    var obj = {};
    var hasAny = false;
    try {
      for (var k in val) {
        var own = false;
        try {
          own = Object.prototype.hasOwnProperty.call(val, k);
        } catch (ignoreOwn) {
          own = false;
        }
        if (!own) {
          continue;
        }
        try {
          var v = val[k];
          if (typeof v !== 'function' && v !== undefined) {
            obj[k] = TX.safeCloneValue(v, d + 1);
            hasAny = true;
          }
        } catch (ignoreProp) {}
      }
    } catch (ignoreIter) {}
    return hasAny ? obj : null;
  }
  return null;
};

/* Effective clip speed: uses TrackItem.getSpeed() when available, else derives (out-in)/(end-start). */
TX.getClipSpeed = function (clip) {
  if (!clip) {
    return 1;
  }
  try {
    if (typeof clip.getSpeed === 'function') {
      var sp = Number(clip.getSpeed());
      if (isFinite(sp) && sp > 0) {
        return sp;
      }
    }
  } catch (ignoreSp) {}
  try {
    var tlDur = Number(TX.subTicks(TX.toTickString(clip.end), TX.toTickString(clip.start)));
    var srcDur = Number(TX.subTicks(TX.toTickString(clip.outPoint), TX.toTickString(clip.inPoint)));
    if (isFinite(tlDur) && isFinite(srcDur) && tlDur > 0 && srcDur > 0) {
      var ratio = srcDur / tlDur;
      if (Math.abs(ratio - 1) < 0.0001) {
        return 1;
      }
      return ratio;
    }
  } catch (ignoreDerive) {}
  return 1;
};

/* Convert sequence timeline ticks -> clip source-media Time for Premiere ComponentParam APIs. */
TX.timelineToClipTime = function (clip, timelineTicks) {
  var tl = TX.toTickString(timelineTicks);
  if (!clip) {
    return TX.makeTime(tl);
  }
  var cStart = TX.toTickString(clip.start);
  var cIn = TX.toTickString(clip.inPoint);
  var speed = TX.getClipSpeed(clip);
  var sourceTicks;
  if (Math.abs(speed - 1) < 0.000001) {
    if (cStart === '0' && cIn === '0') {
      sourceTicks = tl;
    } else {
      sourceTicks = TX.addTicks(TX.subTicks(tl, cStart), cIn);
    }
  } else {
    var delta = Number(TX.subTicks(tl, cStart));
    var srcOffset = TX.numberToIntString(delta * speed) || '0';
    sourceTicks = TX.addTicks(srcOffset, cIn);
  }
  return TX.makeTime(sourceTicks);
};

/* Convert clip source-media Time/ticks -> sequence timeline tick string. */
TX.clipTimeToTimelineTicks = function (clip, clipTimeObj) {
  var src = TX.toTickString(clipTimeObj);
  if (!clip) {
    return src;
  }
  var cStart = TX.toTickString(clip.start);
  var cIn = TX.toTickString(clip.inPoint);
  var speed = TX.getClipSpeed(clip);
  if (Math.abs(speed - 1) < 0.000001) {
    if (cStart === '0' && cIn === '0') {
      return src;
    }
    return TX.addTicks(TX.subTicks(src, cIn), cStart);
  }
  var srcDelta = Number(TX.subTicks(src, cIn));
  var tlOffset = TX.numberToIntString(srcDelta / speed) || '0';
  return TX.addTicks(tlOffset, cStart);
};

/* Format ticks as SMPTE timecode ("HH:MM:SS:FF" or drop-frame "HH;MM;SS;FF"). */
TX.ticksToTimecode = function (ticksStr, seq, includeZeroPoint) {
  var tpf = seq && seq.timebase ? Number(seq.timebase) : 10160640000;
  if (!isFinite(tpf) || tpf <= 0) {
    tpf = 10160640000;
  }
  var baseTicks = TX.toTickString(ticksStr);
  var totalTicks =
    includeZeroPoint && seq && seq.zeroPoint
      ? TX.addTicks(baseTicks, TX.toTickString(seq.zeroPoint))
      : baseTicks;
  var settings = null;
  try {
    settings = seq && seq.getSettings ? seq.getSettings() : null;
  } catch (ignoreSet) {}
  var dropFrame = !!(settings && settings.videoDisplayFormat === 102);
  var fps = TX.TICKS_PER_SECOND / tpf;
  var nominalFps = Math.max(1, Math.round(fps));
  var totalFrames = Math.round(Number(totalTicks) / tpf);
  if (!isFinite(totalFrames) || totalFrames < 0) {
    totalFrames = 0;
  }
  var sep = ':';
  var displayFrames = totalFrames;
  if (dropFrame && (nominalFps === 30 || nominalFps === 60)) {
    sep = ';';
    var dropCount = nominalFps === 60 ? 4 : 2;
    var framesPer10Min = nominalFps * 600 - dropCount * 9;
    var framesPerMin = nominalFps * 60 - dropCount;
    var d = Math.floor(totalFrames / framesPer10Min);
    var m = totalFrames % framesPer10Min;
    if (m >= dropCount) {
      displayFrames = totalFrames + dropCount * 9 * d + dropCount * Math.floor((m - dropCount) / framesPerMin);
    } else {
      displayFrames = totalFrames + dropCount * 9 * d;
    }
  }
  var ff = displayFrames % nominalFps;
  var totalSec = Math.floor(displayFrames / nominalFps);
  var ss = totalSec % 60;
  var totalMin = Math.floor(totalSec / 60);
  var mm = totalMin % 60;
  var hh = Math.floor(totalMin / 60);
  function pad2(n) {
    return n < 10 ? '0' + String(n) : String(n);
  }
  return pad2(hh) + sep + pad2(mm) + sep + pad2(ss) + sep + pad2(ff);
};

/* Compute exact QE timecode at a given sequence tick using CTI.timecode (with fallback). */
TX.qeTimecodeAt = function (seq, qseq, ticksStr) {
  var s = String(ticksStr);
  try {
    if (seq && typeof seq.setPlayerPosition === 'function' && qseq && qseq.CTI) {
      seq.setPlayerPosition(s);
      var tc = qseq.CTI.timecode;
      if (tc && typeof tc === 'string' && /^\d+[:;]\d{2}[:;]\d{2}[:;]\d{2}$/.test(tc)) {
        return tc;
      }
    }
  } catch (ignoreCti) {}
  return TX.ticksToTimecode(s, seq, true);
};

TX.nowIso = function () {
  var d = new Date();
  function p(n) {
    return n < 10 ? '0' + n : String(n);
  }
  return (
    d.getUTCFullYear() +
    '-' +
    p(d.getUTCMonth() + 1) +
    '-' +
    p(d.getUTCDate()) +
    'T' +
    p(d.getUTCHours()) +
    ':' +
    p(d.getUTCMinutes()) +
    ':' +
    p(d.getUTCSeconds()) +
    'Z'
  );
};
