// spec: ARCHITECTURE §4.1, §4.2, §4.7 (CEP HTTP via cep_node http.request with Buffer.concat UTF-8 decoding + per-endpoint timeouts + browser WebSocket reconnect)
import { createEventEmitter } from '../../core/util/events';
import { HelperError, type HelperErrorCode } from '../errors';
import { type HelperApi, type HelperStatus, type JobHandle } from '../helper-api';
import {
  type AudioSource,
  type FocusInfo,
  type HealthInfo,
  type HelperEvent,
  type HotkeyBinding,
  type JobStatus,
  type McpRegistry,
  type MediaProbe,
  type ModelId,
  type ModelInfo,
  type SilenceRequest,
  type SilenceResult,
  type TrackRequest,
  type TrackResult,
  type TranscribeRequest,
  type TranscriptJson,
  type TranscriptSegmentWire,
} from '../helper-types';
import { getCepNodeRequire } from './cep-env';

export interface SessionInfo {
  port: number;
  token: string;
  pid: number;
  protocol: number;
  startedAt: string;
}

export interface NodeHttpModule {
  request(
    opts: {
      hostname: string;
      port: number;
      path: string;
      method: string;
      headers: Record<string, string | number>;
    },
    cb: (res: {
      statusCode?: number;
      on(ev: string, fn: (chunk: unknown) => void): void;
    }) => void,
  ): {
    on(ev: string, fn: (err: Error & { code?: string }) => void): void;
    setTimeout?(ms: number, cb: () => void): void;
    destroy?(err?: Error): void;
    write(data: string): void;
    end(): void;
  };
}

export type HelperClientRole = 'panel' | 'background';

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const MODEL_IMPORT_TIMEOUT_MS = 300_000;
const MEDIA_OP_TIMEOUT_MS = 60_000;
const JOB_RESULT_TIMEOUT_MS = 60_000;
const CLIPBOARD_TIMEOUT_MS = 30_000;

function decodeUtf8Chunks(chunks: Uint8Array[]): string {
  if (chunks.length === 0) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.concat(chunks).toString('utf8');
  }
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

function toChunkBytes(chunk: unknown): Uint8Array {
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(chunk)) {
    return chunk;
  }
  if (chunk instanceof Uint8Array) {
    return chunk;
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(String(chunk), 'utf8');
  }
  return new TextEncoder().encode(String(chunk));
}

function isSessionInvalidatingNetworkError(err: Error & { code?: string }): boolean {
  const code = err.code ?? '';
  if (
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ENOTFOUND' ||
    code === 'EHOSTUNREACH'
  ) {
    return true;
  }
  const msg = err.message.toUpperCase();
  return msg.includes('ECONNREFUSED') || msg.includes('ECONNRESET');
}

export class CepHelperClient implements HelperApi {
  private session: SessionInfo | null = null;
  private currentStatus: HelperStatus = { state: 'stopped' };
  private ws: WebSocket | null = null;
  private wsSessionKey: string | null = null;
  private reconnectDelayMs = 500;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly role: HelperClientRole;
  private readonly events = createEventEmitter<Record<HelperEvent['type'], HelperEvent>>();
  private readonly loadSession: () => Promise<SessionInfo | null>;
  private readonly spawnHelper?: () => Promise<SessionInfo>;
  private readonly httpModOverride?: NodeHttpModule;
  private readonly defaultTimeoutMs: number;

  constructor(opts: {
    loadSession: () => Promise<SessionInfo | null>;
    spawnHelper?: () => Promise<SessionInfo>;
    role?: HelperClientRole;
    httpMod?: NodeHttpModule;
    defaultTimeoutMs?: number;
  }) {
    this.loadSession = opts.loadSession;
    if (opts.spawnHelper) {
      this.spawnHelper = opts.spawnHelper;
    }
    this.role = opts.role ?? 'panel';
    if (opts.httpMod) {
      this.httpModOverride = opts.httpMod;
    }
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  status(): HelperStatus {
    return this.currentStatus;
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.closeCurrentWs();
  }

  private closeCurrentWs(): void {
    const old = this.ws;
    this.ws = null;
    this.wsSessionKey = null;
    if (old) {
      old.onopen = null;
      old.onmessage = null;
      old.onclose = null;
      old.onerror = null;
      try {
        old.close();
      } catch {
        // ignore close error
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed) return;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(8000, this.reconnectDelayMs * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.disposed) return;
      void this.loadSession()
        .then((s) => {
          if (this.disposed) return;
          if (s) {
            this.session = s;
            this.ensureEvents();
          } else {
            // Session file may be transiently absent while helper restarts; keep retrying
            this.scheduleReconnect();
          }
        })
        .catch(() => {
          if (!this.disposed) {
            this.scheduleReconnect();
          }
        });
    }, delay);
  }

  async ensureSession(): Promise<SessionInfo> {
    if (this.session) {
      this.ensureEvents();
      return this.session;
    }
    const loaded = await this.loadSession();
    if (loaded) {
      this.session = loaded;
      this.ensureEvents();
      return loaded;
    }
    throw new HelperError('UNREACHABLE', 'TextherHelper session not found');
  }

  async start(): Promise<HealthInfo> {
    this.disposed = false;
    this.currentStatus = { state: 'starting' };
    try {
      const existing = await this.loadSession();
      if (existing) {
        this.session = existing;
        try {
          const h = await this.health();
          this.ensureEvents();
          return h;
        } catch {
          this.session = null;
        }
      }
      if (!this.spawnHelper) {
        throw new HelperError('UNREACHABLE', 'Helper is not running and launcher is unavailable');
      }
      this.session = await this.spawnHelper();
      const h = await this.health();
      this.ensureEvents();
      return h;
    } catch (err) {
      this.currentStatus = {
        state: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
      throw err;
    }
  }

  ensureEvents(): void {
    if (this.disposed || !this.session || typeof WebSocket === 'undefined') return;
    const { port, token } = this.session;
    const key = `${port}:${token}`;
    if (this.ws) {
      const openOrConnecting =
        this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING;
      if (this.wsSessionKey === key && openOrConnecting) {
        return;
      }
      this.closeCurrentWs();
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // ARCHITECTURE §4.2: Sec-WebSocket-Protocol carries token, never query string; ?role distinguishes background vs panel
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/v1/events?role=${encodeURIComponent(this.role)}`,
      ['texther.v1', `auth.${token}`],
    );
    this.ws = ws;
    this.wsSessionKey = key;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectDelayMs = 500;
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      try {
        const parsed = JSON.parse(String(ev.data)) as HelperEvent;
        if (parsed.type === 'hello') {
          this.currentStatus = { state: 'ready', health: parsed.health };
        }
        this.events.emit(parsed.type, parsed);
      } catch {
        // ignore malformed frame
      }
    };
    ws.onclose = () => {
      if (this.ws === ws) {
        this.ws = null;
        this.wsSessionKey = null;
      }
      this.scheduleReconnect();
    };
  }

  private getHttpModule(): NodeHttpModule {
    if (this.httpModOverride) return this.httpModOverride;
    const cepReq = getCepNodeRequire();
    if (!cepReq) {
      throw new HelperError('UNREACHABLE', 'cep_node http module unavailable');
    }
    return cepReq('http') as NodeHttpModule;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<T> {
    const sess = await this.ensureSession();
    const httpMod = this.getHttpModule();
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const req = httpMod.request(
        {
          hostname: '127.0.0.1',
          port: sess.port,
          path,
          method,
          headers: {
            Host: `127.0.0.1:${sess.port}`,
            Authorization: `Bearer ${sess.token}`,
            ...(payload !== undefined
              ? { 'Content-Type': 'application/json', 'Content-Length': new TextEncoder().encode(payload).length }
              : {}),
          },
        },
        (res) => {
          const chunks: Uint8Array[] = [];
          res.on('data', (chunk) => {
            chunks.push(toChunkBytes(chunk));
          });
          res.on('end', () => {
            const raw = decodeUtf8Chunks(chunks);
            const status = res.statusCode ?? 0;
            if (status >= 200 && status < 300) {
              if (!raw) {
                done(() => resolve({} as T));
                return;
              }
              try {
                const parsed = JSON.parse(raw) as T;
                done(() => resolve(parsed));
              } catch (parseErr) {
                const detail = parseErr instanceof Error ? parseErr.message : String(parseErr);
                done(() =>
                  reject(new HelperError('INTERNAL', `Malformed JSON from helper on ${method} ${path}: ${detail}`)),
                );
              }
              return;
            }
            if (status === 401) {
              // Token stale (e.g. helper restarted on same port): force session reload on next call
              this.session = null;
            }
            let code: HelperErrorCode = status === 401 ? 'UNAUTHORIZED' : 'INTERNAL';
            let msg = `Helper HTTP ${status}`;
            try {
              const errBody = JSON.parse(raw) as { error?: { code?: HelperErrorCode; message?: string } };
              if (errBody.error?.code) code = errBody.error.code;
              if (errBody.error?.message) msg = errBody.error.message;
            } catch {
              // ignore non-JSON error body
            }
            done(() => reject(new HelperError(code, msg, status)));
          });
        },
      );
      const onTimeout = (): void => {
        // Do NOT wipe this.session on slow-endpoint timeouts; helper may still be healthy
        req.destroy?.();
        done(() => reject(new HelperError('UNREACHABLE', `Helper request timed out (${timeoutMs}ms)`)));
      };
      const timer = setTimeout(onTimeout, timeoutMs);
      req.setTimeout?.(timeoutMs, onTimeout);
      req.on('error', (err) => {
        if (isSessionInvalidatingNetworkError(err)) {
          this.session = null;
        }
        done(() => reject(new HelperError('UNREACHABLE', err.message)));
      });
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }

  private startJob<R>(path: string, body: unknown, withPartial = false): Promise<JobHandle<R>> {
    return this.request<{ jobId: string }>('POST', path, body).then(({ jobId }) => {
      const progressBus = createEventEmitter<{ p: { progress: number; stage: string; etaMs?: number } }>();
      const partialBus = withPartial ? createEventEmitter<{ s: TranscriptSegmentWire[] }>() : null;
      let resolveResult!: (v: R) => void;
      let rejectResult!: (e: unknown) => void;
      let settled = false;
      const result = new Promise<R>((res, rej) => {
        resolveResult = res;
        rejectResult = rej;
      });
      const unsubs: (() => void)[] = [];
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      const cleanup = (): void => {
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        for (const u of unsubs) u();
        unsubs.length = 0;
      };
      const settleDone = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        void this.request<R>(
          'GET',
          `/v1/jobs/${encodeURIComponent(jobId)}/result`,
          undefined,
          JOB_RESULT_TIMEOUT_MS,
        ).then(resolveResult, rejectResult);
      };
      const settleFailed = (code: string | undefined, message: string): void => {
        if (settled) return;
        settled = true;
        cleanup();
        rejectResult(new HelperError((code as HelperErrorCode) ?? 'INTERNAL', message));
      };
      const settleCancelled = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        rejectResult(new HelperError('CANCELLED', 'Job cancelled'));
      };
      unsubs.push(
        this.on('job.progress', (e) => {
          if (e.jobId === jobId) {
            progressBus.emit('p', {
              progress: e.progress,
              stage: e.stage,
              ...(e.etaMs !== undefined ? { etaMs: e.etaMs } : {}),
            });
          }
        }),
      );
      if (partialBus) {
        unsubs.push(
          this.on('job.partial', (e) => {
            if (e.jobId === jobId) partialBus.emit('s', e.segments);
          }),
        );
      }
      unsubs.push(
        this.on('job.done', (e) => {
          if (e.jobId === jobId) settleDone();
        }),
      );
      unsubs.push(
        this.on('job.failed', (e) => {
          if (e.jobId === jobId) settleFailed(e.error.code, e.error.message);
        }),
      );
      unsubs.push(
        this.on('job.cancelled', (e) => {
          if (e.jobId === jobId) settleCancelled();
        }),
      );

      // Safety-net HTTP poll in case WS reconnects or misses a terminal job event
      let pollBusy = false;
      let consecutiveFailures = 0;
      pollTimer = setInterval(() => {
        if (settled || pollBusy) return;
        pollBusy = true;
        void this.request<JobStatus>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`)
          .then((st) => {
            consecutiveFailures = 0;
            if (settled) return;
            if (st.state === 'done') {
              settleDone();
            } else if (st.state === 'failed') {
              settleFailed(st.error?.code, st.error?.message ?? 'Job failed');
            } else if (st.state === 'cancelled') {
              settleCancelled();
            } else if (st.state === 'running') {
              progressBus.emit('p', {
                progress: st.progress,
                stage: st.stage ?? 'running',
                ...(st.etaMs !== undefined ? { etaMs: st.etaMs } : {}),
              });
            }
          })
          .catch((err) => {
            if (settled) return;
            if (err instanceof HelperError && err.code === 'NOT_FOUND') {
              settleFailed('NOT_FOUND', 'Helper job disappeared (helper restarted)');
              return;
            }
            consecutiveFailures++;
            if (consecutiveFailures >= 5) {
              const msg = err instanceof Error ? err.message : 'Lost connection to TextherHelper';
              settleFailed('UNREACHABLE', msg);
            }
          })
          .finally(() => {
            pollBusy = false;
          });
      }, 2000);

      return {
        jobId,
        progress$: { subscribe: (fn) => progressBus.on('p', fn) },
        ...(partialBus ? { partial$: { subscribe: (fn) => partialBus.on('s', fn) } } : {}),
        result,
        cancel: async () => {
          await this.request('POST', `/v1/jobs/${encodeURIComponent(jobId)}/cancel`, {});
        },
      };
    });
  }

  async health(): Promise<HealthInfo> {
    const h = await this.request<HealthInfo>('GET', '/v1/health');
    if (h.protocol !== 1) {
      throw new HelperError('UNSUPPORTED', 'Helper version mismatch — reinstall Texther');
    }
    this.currentStatus = { state: 'ready', health: h };
    return h;
  }

  models(): Promise<ModelInfo[]> {
    return this.request('GET', '/v1/models');
  }
  downloadModel(id: ModelId): Promise<JobHandle<void>> {
    return this.startJob('/v1/models/download', { id });
  }
  importModel(id: ModelId, path: string): Promise<ModelInfo> {
    return this.request('POST', '/v1/models/import', { id, path }, MODEL_IMPORT_TIMEOUT_MS);
  }
  async deleteModel(id: ModelId): Promise<void> {
    await this.request('DELETE', `/v1/models/${encodeURIComponent(id)}`);
  }
  transcribe(r: TranscribeRequest): Promise<JobHandle<TranscriptJson>> {
    return this.startJob('/v1/jobs/transcribe', r, true);
  }
  silence(r: SilenceRequest): Promise<JobHandle<SilenceResult>> {
    return this.startJob('/v1/jobs/silence', r);
  }
  peaks(audio: AudioSource, pointsPerSecond: number): Promise<JobHandle<{ peaks: number[]; rms: number[] }>> {
    return this.startJob('/v1/jobs/peaks', { audio, pointsPerSecond });
  }
  track(r: TrackRequest): Promise<JobHandle<TrackResult>> {
    return this.startJob('/v1/jobs/track', r);
  }
  renderAudio(audio: AudioSource, outPath: string): Promise<JobHandle<{ path: string }>> {
    return this.startJob('/v1/jobs/render-audio', { audio, outPath, sampleRate: 48000, channels: 2 });
  }
  analyzeImage(path: string, op: 'alphaBounds' | 'histogram' | 'bannerDetect'): Promise<JobHandle<unknown>> {
    return this.startJob('/v1/jobs/analyze-image', { path, op });
  }
  probe(path: string): Promise<MediaProbe> {
    return this.request('POST', '/v1/media/probe', { path }, MEDIA_OP_TIMEOUT_MS);
  }
  sourceFrame(path: string, timeSec: number, outPath: string, maxWidth?: number) {
    return this.request<{ path: string; width: number; height: number }>(
      'POST',
      '/v1/media/frame',
      {
        path,
        timeSec,
        outPath,
        ...(maxWidth !== undefined ? { maxWidth } : {}),
      },
      MEDIA_OP_TIMEOUT_MS,
    );
  }
  clipboardState() {
    return this.request<{ hasImage: boolean; formats: string[]; width?: number; height?: number }>(
      'GET',
      '/v1/clipboard/state',
    );
  }
  async clipboardImage(dir: string, basename: string) {
    try {
      return await this.request<{ path: string; width: number; height: number }>(
        'POST',
        '/v1/clipboard/image',
        { dir, basename },
        CLIPBOARD_TIMEOUT_MS,
      );
    } catch (err) {
      if (err instanceof HelperError && err.code === 'NOT_FOUND') return null;
      throw err;
    }
  }
  setHotkeys(bindings: HotkeyBinding[]) {
    return this.request<{ registered: string[]; failed: { id: string; reason: string }[] }>('PUT', '/v1/hotkeys', {
      bindings,
    });
  }
  async setSmartPaste(enabled: boolean, accelerator: 'Ctrl+V' | 'Ctrl+Cmd+V' = 'Ctrl+V'): Promise<void> {
    await this.request('PUT', '/v1/smart-paste', { enabled, accelerator });
  }
  focus(): Promise<FocusInfo> {
    return this.request('GET', '/v1/focus');
  }
  async fonts(): Promise<{ family: string; styles: string[] }[]> {
    const r = await this.request<{ families: { family: string; styles: string[] }[] }>(
      'GET',
      '/v1/fonts',
      undefined,
      MEDIA_OP_TIMEOUT_MS,
    );
    return r.families;
  }
  async keystroke(accelerator: string): Promise<void> {
    await this.request('POST', '/v1/input/keystroke', { accelerator });
  }
  permissions() {
    return this.request<{ accessibility: 'granted' | 'denied' | 'not-required' }>('GET', '/v1/permissions');
  }
  async promptAccessibility(): Promise<void> {
    await this.request('POST', '/v1/permissions/accessibility/prompt', {});
  }
  async registerUriScheme(): Promise<boolean> {
    const r = await this.request<{ registered: boolean }>('POST', '/v1/uri/register', {});
    return r.registered;
  }
  controlSurface(op: 'command' | 'play' | 'stop' | 'list', commandId?: string) {
    return this.request<{ executed: boolean; commands?: string[] }>('POST', '/v1/cs/request', {
      op,
      ...(commandId ? { commandId } : {}),
    });
  }
  async registerMcpRegistry(registry: McpRegistry): Promise<void> {
    await this.request('PUT', '/v1/mcp/registry', registry);
  }
  async sendMcpResponse(payload: { callId: string; result?: unknown; error?: unknown }): Promise<void> {
    await this.request('POST', '/v1/mcp/response', payload);
  }
  async sendMcpProgress(payload: { callId: string; progress: number; total?: number; message?: string }): Promise<void> {
    await this.request('POST', '/v1/mcp/progress', payload);
  }
  on<T extends HelperEvent['type']>(
    type: T,
    fn: (e: Extract<HelperEvent, { type: T }>) => void,
  ): () => void {
    return this.events.on(type, fn as (e: HelperEvent) => void);
  }
}
