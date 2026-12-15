/* spec: ARCHITECTURE §3.1, §3.5 — TX.dispatch (always returns JSON envelope, never throws) */
TX.dispatch = function (requestJson) {
  var started = new Date().getTime();
  var reqId = '';
  try {
    var req = typeof requestJson === 'string' ? JSON.parse(requestJson) : requestJson;
    if (!req || typeof req !== 'object' || !req.method) {
      return JSON.stringify({
        id: reqId,
        ok: false,
        error: { code: 'BAD_PARAMS', message: 'Malformed HostRequest envelope' },
        ms: new Date().getTime() - started
      });
    }
    reqId = String(req.id || '');
    var handler = TX.handlers[req.method];
    if (typeof handler !== 'function') {
      return JSON.stringify({
        id: reqId,
        ok: false,
        error: { code: 'UNSUPPORTED', message: 'Unknown host method: ' + String(req.method) },
        ms: new Date().getTime() - started
      });
    }
    var data = handler(req.params || {});
    return JSON.stringify({
      id: reqId,
      ok: true,
      data: data === undefined ? null : data,
      ms: new Date().getTime() - started
    });
  } catch (e) {
    var code = e && e.txCode ? String(e.txCode) : 'DOM_ERROR';
    var msg = e && e.message ? String(e.message) : String(e);
    var detail = e && e.txDetail ? String(e.txDetail) : undefined;
    var errObj = { code: code, message: msg };
    if (detail !== undefined) {
      errObj.detail = detail;
    }
    return JSON.stringify({
      id: reqId,
      ok: false,
      error: errObj,
      ms: new Date().getTime() - started
    });
  }
};
