// spec: ARCHITECTURE §3.1 (FIFO concurrency-1 evalScript queue, double JSON encoding, ES3 U+2028/U+2029 escaping, per-method timeouts, ExtendScript reset recovery)
import { createId } from '../../core/util/ids';
import { HostError } from '../errors';
import { type HostApi, type HostClient, type HostMethod } from '../host-api';
import { type HostRequest, type HostResponse } from '../host-protocol';
import { type CsInterfaceLike } from './cep-env';

interface QueueItem {
  script: string;
  timeoutMs: number;
  resolve: (raw: string) => void;
  reject: (err: Error) => void;
}

/**
 * Per-method timeout overrides for slow Premiere Pro ExtendScript operations (ms).
 */
export const DEFAULT_METHOD_TIMEOUTS_MS: Readonly<Partial<Record<HostMethod, number>>> = {
  'audio.exportMix': 300_000,
  'clip.removeRanges': 180_000,
  'project.importFiles': 180_000,
  'sequence.exportFramePng': 120_000,
  'sequence.snapshot': 120_000,
  'sequence.clone': 120_000,
  'mogrt.import': 120_000,
  'param.write': 120_000,
  'clip.razor': 120_000,
};

/**
 * Produces an ES3-safe JSON string literal by escaping U+2028 (Line Separator)
 * and U+2029 (Paragraph Separator), which are illegal inside ES3 string literals.
 */
export function escapeEs3JsonString(value: string): string {
  return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * Encodes literal `%` signs as `%25` before passing an already-decoded path
 * to ExtendScript `new File(...)`, which URI-decodes `%XX` sequences.
 */
export function encodeExtendScriptFilePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/%/g, '%25');
}

export class CepHost implements HostClient {
  private readonly cs: CsInterfaceLike;
  private readonly defaultTimeoutMs: number;
  private readonly jsxPath: string | null;
  private readonly methodTimeouts: Readonly<Partial<Record<HostMethod, number>>>;
  private readonly queue: QueueItem[] = [];
  private busy = false;
  private bundleEnsured = false;
  private bundleLoadPromise: Promise<void> | null = null;

  constructor(
    cs: CsInterfaceLike,
    defaultTimeoutMs = 30_000,
    jsxPath?: string,
    methodTimeouts?: Partial<Record<HostMethod, number>>,
  ) {
    this.cs = cs;
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.jsxPath = jsxPath ? jsxPath.replace(/\\/g, '/') : null;
    this.methodTimeouts =
      methodTimeouts ?? (defaultTimeoutMs >= 1000 ? DEFAULT_METHOD_TIMEOUTS_MS : {});
  }

  getTimeoutForMethod(method: HostMethod): number {
    const override = this.methodTimeouts[method];
    return override !== undefined ? Math.max(this.defaultTimeoutMs, override) : this.defaultTimeoutMs;
  }

  private enqueue(script: string, timeoutMs: number): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.queue.push({ script, timeoutMs, resolve, reject });
      this.drain();
    });
  }

  private drain(): void {
    if (this.busy || this.queue.length === 0) return;
    const item = this.queue.shift()!;
    this.busy = true;
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      this.busy = false;
      item.reject(new HostError('TIMEOUT', `ExtendScript call timed out after ${item.timeoutMs} ms`));
      this.drain();
    }, item.timeoutMs);

    try {
      this.cs.evalScript(item.script, (raw) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.busy = false;
        item.resolve(raw);
        this.drain();
      });
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        this.busy = false;
        item.reject(new HostError('JSX_EVAL', err instanceof Error ? err.message : String(err)));
        this.drain();
      }
    }
  }

  private ensureBundleLoaded(): Promise<void> {
    if (this.bundleEnsured || !this.jsxPath) return Promise.resolve();
    if (this.bundleLoadPromise) return this.bundleLoadPromise;
    const encodedPath = encodeExtendScriptFilePath(this.jsxPath);
    const loadScript =
      `try { ` +
      `var __txf = new File(${escapeEs3JsonString(encodedPath)}); ` +
      `if (!__txf.exists) { "ERR:JSX bundle not found: " + __txf.fsName; } ` +
      `else { $.evalFile(__txf); (typeof TX === "object" && typeof TX.dispatch === "function") ? "OK" : "ERR:TX.dispatch missing after evalFile"; }` +
      ` } catch (__e) { "ERR:" + ((__e && __e.message) ? String(__e.message) : String(__e)) + ((__e && __e.line) ? (" (line " + __e.line + ")") : ""); }`;
    const p = this.enqueue(loadScript, this.defaultTimeoutMs)
      .then(async (res) => {
        if (res === 'OK') {
          this.bundleEnsured = true;
          return;
        }
        if (res.startsWith('ERR:')) {
          throw new HostError('JSX_EVAL', `ExtendScript load error: ${res.slice(4)}`, res);
        }
        const probe = await this.enqueue('String(1 + 1)', 5000).catch((e) => String(e));
        const g = globalThis as unknown as { __adobe_cep__?: { evalScript?: unknown } };
        const hasEval = typeof g.__adobe_cep__?.evalScript === 'function';
        throw new HostError(
          'JSX_EVAL',
          `ExtendScript loader failed (raw=${JSON.stringify(res)}, probe=${JSON.stringify(probe)}, hasEval=${String(hasEval)})`,
          res,
        );
      })
      .finally(() => {
        this.bundleLoadPromise = null;
      });
    this.bundleLoadPromise = p;
    return p;
  }

  private async executeCall(method: HostMethod, script: string, timeoutMs: number, allowRetry: boolean): Promise<unknown> {
    await this.ensureBundleLoaded();
    const raw = await this.enqueue(script, timeoutMs);

    if (raw === 'EvalScript error.' || raw === 'undefined' || !raw) {
      const probe = await this.enqueue('String(typeof TX) + ":" + String(typeof app)', 5000).catch((e) =>
        String(e),
      );
      if (allowRetry && this.jsxPath && probe.startsWith('undefined:')) {
        this.bundleEnsured = false;
        return this.executeCall(method, script, timeoutMs, false);
      }
      throw new HostError(
        'JSX_EVAL',
        `ExtendScript failed for ${method} (raw=${JSON.stringify(raw)}, probe=${JSON.stringify(probe)})`,
        raw,
      );
    }

    let parsed: HostResponse;
    try {
      parsed = JSON.parse(raw) as HostResponse;
    } catch {
      throw new HostError('JSX_EVAL', `Invalid JSON returned from ExtendScript for ${method}`, raw.slice(0, 200));
    }

    if (!parsed.ok) {
      if (allowRetry && this.jsxPath && parsed.error.code === 'JSX_EVAL') {
        const probe = await this.enqueue('String(typeof TX) + ":" + String(typeof app)', 5000).catch(() => '');
        if (probe.startsWith('undefined:')) {
          this.bundleEnsured = false;
          return this.executeCall(method, script, timeoutMs, false);
        }
      }
      throw new HostError(parsed.error.code, parsed.error.message, parsed.error.detail);
    }

    return parsed.data;
  }

  call<M extends HostMethod>(method: M, ...params: Parameters<HostApi[M]>): ReturnType<HostApi[M]> {
    const req: HostRequest = {
      id: createId('req'),
      method,
      params: params[0] ?? {},
      v: 1,
    };
    const requestJson = JSON.stringify(req);
    // ARCHITECTURE §3.1: double JSON encoding + ES3 U+2028/U+2029 escaping avoids every quoting/line-terminator issue
    const script =
      `try { TX.dispatch(${escapeEs3JsonString(requestJson)}); } ` +
      `catch (__e) { ` +
      `var __m = ((__e && __e.message) ? String(__e.message) : String(__e)) + ((__e && __e.line) ? (" (line " + __e.line + ")") : ""); ` +
      `'{"id":"","ok":false,"error":{"code":"JSX_EVAL","message":"' + __m.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"').replace(/[\\r\\n\\t]+/g, " ") + '"},"ms":0}'; ` +
      `}`;

    const timeoutMs = this.getTimeoutForMethod(method);
    return this.executeCall(method, script, timeoutMs, true) as ReturnType<HostApi[M]>;
  }
}
