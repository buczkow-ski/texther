/* spec: ARCHITECTURE §9 — TX.probeReport() verbose diagnostic dump for docs/DOM_PROBE_RESULTS.md */
TX.probeReport = function () {
  return {
    version: TX.VERSION,
    info: TX.handlers['app.info'](),
    caps: TX.caps(),
    'native': TX.handlers['native.status'](),
    probedAt: TX.nowIso()
  };
};
