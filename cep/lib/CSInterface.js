/* Minimal compatible Adobe CEP CSInterface wrapper (CEP 12) */
function CSEvent(type, scope, appId, extensionId) {
  this.type = type;
  this.scope = scope;
  this.appId = appId;
  this.extensionId = extensionId;
  this.data = '';
}

function CSInterface() {}

CSInterface.prototype.getHostEnvironment = function () {
  if (window.__adobe_cep__ && window.__adobe_cep__.getHostEnvironment) {
    try {
      var raw = window.__adobe_cep__.getHostEnvironment();
      if (!raw) return {};
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) {
      return {};
    }
  }
  return {};
};

CSInterface.prototype.evalScript = function (script, callback) {
  var cb = callback || function () {};
  if (window.__adobe_cep__ && window.__adobe_cep__.evalScript) {
    window.__adobe_cep__.evalScript(script, cb);
  } else {
    cb('EvalScript error.');
  }
};

CSInterface.prototype.dispatchEvent = function (event) {
  if (window.__adobe_cep__ && window.__adobe_cep__.dispatchEvent) {
    window.__adobe_cep__.dispatchEvent(event);
  }
};

CSInterface.prototype.addEventListener = function (type, listener, obj) {
  if (window.__adobe_cep__ && window.__adobe_cep__.addEventListener) {
    window.__adobe_cep__.addEventListener(type, listener, obj);
  }
};

CSInterface.prototype.removeEventListener = function (type, listener, obj) {
  if (window.__adobe_cep__ && window.__adobe_cep__.removeEventListener) {
    window.__adobe_cep__.removeEventListener(type, listener, obj);
  }
};

CSInterface.prototype.getSystemPath = function (pathType) {
  if (window.__adobe_cep__ && window.__adobe_cep__.getSystemPath) {
    var raw = window.__adobe_cep__.getSystemPath(pathType);
    if (!raw) return '.';
    var decoded = raw;
    try {
      decoded = decodeURI(raw);
    } catch (e) {
      decoded = raw;
    }
    return decoded
      .replace(/^file:\/\/\/([A-Za-z]:)/, '$1')
      .replace(/^file:\/\//, '');
  }
  return '.';
};

CSInterface.prototype.requestOpenExtension = function (extensionId, params) {
  if (window.__adobe_cep__ && window.__adobe_cep__.requestOpenExtension) {
    window.__adobe_cep__.requestOpenExtension(extensionId, params || '');
  }
};

CSInterface.prototype.registerKeyEventsInterest = function (keyEventsInterest) {
  if (window.__adobe_cep__ && window.__adobe_cep__.registerKeyEventsInterest) {
    window.__adobe_cep__.registerKeyEventsInterest(keyEventsInterest);
  }
};

CSInterface.prototype.getExtensionID = function () {
  if (window.__adobe_cep__ && window.__adobe_cep__.getExtensionId) {
    return window.__adobe_cep__.getExtensionId();
  }
  return 'com.texther.premiere.panel';
};

CSInterface.prototype.getApplicationID = function () {
  var env = this.getHostEnvironment();
  return (env && env.appId) || 'PPRO';
};

CSInterface.prototype.closeExtension = function () {
  if (window.__adobe_cep__ && window.__adobe_cep__.closeExtension) {
    window.__adobe_cep__.closeExtension();
  }
};

CSInterface.prototype.openURLInDefaultBrowser = function (url) {
  if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) {
    window.cep.util.openURLInDefaultBrowser(url);
  }
};
