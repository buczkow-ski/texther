/* spec: ARCHITECTURE §3.5 — TX namespace, version, guarded ES3 polyfills */
var TX = typeof TX === 'undefined' ? {} : TX;
if (typeof $ !== 'undefined' && $.global) {
  $.global.TX = TX;
}
TX.VERSION = '__TEXTHER_VERSION__';
TX.TICKS_PER_SECOND = 254016000000;
if (!TX.handlers) {
  TX.handlers = {};
}
if (TX.nativeLib === undefined) {
  TX.nativeLib = null;
}

if (!Array.prototype.indexOf) {
  Array.prototype.indexOf = function (searchElement, fromIndex) {
    var i = fromIndex ? Number(fromIndex) : 0;
    if (isNaN(i)) {
      i = 0;
    } else if (i < 0) {
      i = Math.max(0, this.length + Math.ceil(i));
    } else {
      i = Math.floor(i);
    }
    for (; i < this.length; i++) {
      if (this[i] === searchElement) {
        return i;
      }
    }
    return -1;
  };
}

if (!String.prototype.trim) {
  String.prototype.trim = function () {
    return this.replace(/^\s+|\s+$/g, '');
  };
}
