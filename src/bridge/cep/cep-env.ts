// spec: ARCHITECTURE §2.1, §8.2, BUILD §2.3
export interface CepHostEnv {
  appName?: string;
  appVersion?: string;
  appUILocale?: string;
  appSkinInfo?: {
    panelBackgroundColor?: { color?: { red: number; green: number; blue: number; alpha: number } };
  };
}

export interface CsInterfaceLike {
  evalScript(script: string, callback?: (result: string) => void): void;
  dispatchEvent(event: { type: string; scope: string; appId: string; extensionId: string; data: string }): void;
  addEventListener(type: string, listener: (ev: { data: unknown }) => void): void;
  removeEventListener(type: string, listener: (ev: { data: unknown }) => void): void;
  getHostEnvironment(): CepHostEnv;
  getSystemPath(pathType: string): string;
  requestOpenExtension(extensionId: string, params?: string): void;
  registerKeyEventsInterest?(keyEventsInterest: string): void;
  getExtensionID?(): string;
  getApplicationID?(): string;
  closeExtension?(): void;
  openURLInDefaultBrowser?(url: string): void;
}

export interface CepNodeRequire {
  (mod: string): unknown;
}

export function isCepEnvironment(): boolean {
  return typeof globalThis !== 'undefined' && '__adobe_cep__' in globalThis;
}

export function getCepNodeRequire(): CepNodeRequire | null {
  const g = globalThis as unknown as { cep_node?: { require?: CepNodeRequire } };
  return typeof g.cep_node?.require === 'function' ? g.cep_node.require : null;
}

interface RawAdobeCep {
  evalScript?(script: string, callback?: (result: string) => void): void;
  dispatchEvent?(event: { type: string; scope: string; appId: string; extensionId: string; data: string }): void;
  addEventListener?(type: string, listener: (ev: { data: unknown }) => void): void;
  removeEventListener?(type: string, listener: (ev: { data: unknown }) => void): void;
  getHostEnvironment?(): string | CepHostEnv;
  getSystemPath?(pathType: string): string;
  requestOpenExtension?(extensionId: string, params?: string): void;
  registerKeyEventsInterest?(keyEventsInterest: string): void;
  getExtensionId?(): string;
  closeExtension?(): void;
}

function safeDecodeUri(raw: string): string {
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

export function getCsInterface(): CsInterfaceLike | null {
  const g = globalThis as unknown as {
    CSInterface?: new () => CsInterfaceLike;
    __adobe_cep__?: RawAdobeCep;
  };
  if (typeof g.CSInterface === 'function') {
    return new g.CSInterface();
  }
  const cep = g.__adobe_cep__;
  if (!cep) return null;

  // Built-in fallback wrapper directly over __adobe_cep__ so CEP never fails if CSInterface.js hasn't loaded yet
  const getHostEnvironment = (): CepHostEnv => {
    try {
      const raw = cep.getHostEnvironment?.();
      if (!raw) return {};
      return typeof raw === 'string' ? (JSON.parse(raw) as CepHostEnv) : raw;
    } catch {
      return {};
    }
  };
  return {
    evalScript(script, callback) {
      if (cep.evalScript) cep.evalScript(script, callback ?? (() => {}));
      else callback?.('EvalScript error.');
    },
    dispatchEvent(event) {
      cep.dispatchEvent?.(event);
    },
    addEventListener(type, listener) {
      cep.addEventListener?.(type, listener);
    },
    removeEventListener(type, listener) {
      cep.removeEventListener?.(type, listener);
    },
    getHostEnvironment,
    getSystemPath(pathType) {
      const raw = cep.getSystemPath?.(pathType);
      if (!raw) return '.';
      return safeDecodeUri(raw)
        .replace(/^file:\/\/\/([A-Za-z]:)/, '$1')
        .replace(/^file:\/\//, '');
    },
    requestOpenExtension(extensionId, params) {
      cep.requestOpenExtension?.(extensionId, params ?? '');
    },
    registerKeyEventsInterest(keyEventsInterest) {
      cep.registerKeyEventsInterest?.(keyEventsInterest);
    },
    getExtensionID() {
      return cep.getExtensionId?.() ?? 'com.texther.premiere.panel';
    },
    getApplicationID() {
      const env = getHostEnvironment() as CepHostEnv & { appId?: string };
      return env.appId ?? 'PPRO';
    },
    closeExtension() {
      cep.closeExtension?.();
    },
    openURLInDefaultBrowser(url) {
      const cepUtil = (
        globalThis as unknown as { cep?: { util?: { openURLInDefaultBrowser?(u: string): void } } }
      ).cep?.util;
      cepUtil?.openURLInDefaultBrowser?.(url);
    },
  };
}
