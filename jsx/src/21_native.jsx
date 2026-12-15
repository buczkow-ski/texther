/* spec: ARCHITECTURE §3.4, §10 — optional ExternalObject TX_ExtendScriptLib & TextherImporter status */
TX.loadNativeLib = function (libPath) {
  if (TX.nativeLib) {
    return true;
  }
  try {
    if (typeof ExternalObject !== 'undefined' && libPath) {
      TX.nativeLib = new ExternalObject('lib:' + libPath);
      return true;
    }
  } catch (ignore) {
    TX.nativeLib = null;
  }
  return false;
};

TX.handlers['native.status'] = function () {
  var hasExtLib = !!TX.nativeLib;
  var hasImporter = false;
  try {
    if (TX.nativeLib && typeof TX.nativeLib.hasImporter === 'function') {
      hasImporter = !!TX.nativeLib.hasImporter();
    }
  } catch (ignore) {}
  return {
    extendScriptLib: hasExtLib,
    importer: hasImporter
  };
};
