/* json2.js — Public Domain ES3 JSON polyfill (Douglas Crockford style, hardened for ExtendScript) */
if (typeof JSON !== 'object') {
  JSON = {};
}
(function () {
  function quote(string) {
    var out = '"';
    for (var i = 0; i < string.length; i += 1) {
      var ch = string.charAt(i);
      var code = string.charCodeAt(i);
      if (ch === '\\') {
        out += '\\\\';
      } else if (ch === '"') {
        out += '\\"';
      } else if (ch === '\b') {
        out += '\\b';
      } else if (ch === '\t') {
        out += '\\t';
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\f') {
        out += '\\f';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (code < 32 || code === 0x2028 || code === 0x2029) {
        out += '\\u' + ('0000' + code.toString(16)).slice(-4);
      } else {
        out += ch;
      }
    }
    return out + '"';
  }
  function hasSeen(seen, obj) {
    for (var i = 0; i < seen.length; i += 1) {
      if (seen[i] === obj) {
        return true;
      }
    }
    return false;
  }
  function str(key, holder, seen) {
    var i, k, v, length, partial, value;
    try {
      value = holder[key];
    } catch (eRead) {
      return undefined;
    }
    try {
      if (value && typeof value === 'object' && typeof value.toJSON === 'function') {
        value = value.toJSON(key);
      }
    } catch (eToJson) {
      return undefined;
    }
    switch (typeof value) {
      case 'string':
        return quote(value);
      case 'number':
        return isFinite(value) ? String(value) : 'null';
      case 'boolean':
      case 'null':
        return String(value);
      case 'object':
        if (!value) {
          return 'null';
        }
        if (hasSeen(seen, value)) {
          return undefined;
        }
        seen.push(value);
        try {
          partial = [];
          var tag = '';
          try {
            tag = Object.prototype.toString.apply(value);
          } catch (eTag) {
            tag = '';
          }
          if (tag === '[object Array]') {
            length = value.length;
            for (i = 0; i < length; i += 1) {
              partial[i] = str(i, value, seen) || 'null';
            }
            return partial.length === 0 ? '[]' : '[' + partial.join(',') + ']';
          }
          for (k in value) {
            var isOwn = false;
            try {
              isOwn = Object.prototype.hasOwnProperty.call(value, k);
            } catch (eOwn) {
              isOwn = false;
            }
            if (isOwn) {
              v = str(k, value, seen);
              if (v) {
                partial.push(quote(k) + ':' + v);
              }
            }
          }
          return partial.length === 0 ? '{}' : '{' + partial.join(',') + '}';
        } finally {
          seen.pop();
        }
    }
    return undefined;
  }
  if (typeof JSON.stringify !== 'function') {
    JSON.stringify = function (value) {
      return str('', { '': value }, []);
    };
  }
  if (typeof JSON.parse !== 'function') {
    JSON.parse = function (text) {
      var s = String(text)
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
      if (
        /^[\],:{}\s]*$/.test(
          s
            .replace(/\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4})/g, '@')
            .replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, ']')
            .replace(/(?:^|:|,)(?:\s*\[)+/g, '')
        )
      ) {
        return eval('(' + s + ')');
      }
      throw new SyntaxError('JSON.parse');
    };
  }
})();
