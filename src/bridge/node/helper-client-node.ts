// spec: ARCHITECTURE §4.2, §4.4, §4.7 (Node HTTP + MiniWebSocket HelperApi client)
import * as http from 'node:http';
import { createEventEmitter } from '../../core/util/events';
import { HelperError, type HelperErrorCode } from '../errors';
import { type HelperApi, type HelperStatus, type JobHandle } from '../helper-api';
import {
  type AudioSource,
  type FocusInfo,
  type HealthInfo,
  type HelperEvent,
  type HotkeyBinding,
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
import { MiniWebSocket } from './mini-ws';

export interface NodeHelperClientOptions {
  port: number;
  token: string;
  host?: string;
}

export class NodeHelperClient implements HelperApi {
  private readonly host: string;
  private readonly port: number;
  private readonly token: string;
  private currentStatus: HelperStatus = { state: 'stopped' };
  private ws: MiniWebSocket | null = null;
  private readonly events = createEventEmitter<Record<HelperEvent['type'], HelperEvent>>();

  constructor(opts: NodeHelperClientOptions) {
    this.host = opts.host ?? '127.0.0.1';
    this.port = opts.port;
    this.token = opts.token;
  }

  status(): HelperStatus {
    return this.currentStatus;
  }

  async connectEvents(): Promise<{ selectedProtocol: string | null }> {
    if (this.ws) this.ws.close();
    const ws = new MiniWebSocket();
    const res = await ws.connect({
      host: this.host,
      port: this.port,
      path: '/v1/events',
      protocols: ['texther.v1', `auth.${this.token}`],
    });
    this.ws = ws;
    ws.onMessage((raw) => {
      try {
        const parsed = JSON.parse(raw) as HelperEvent;
        if (parsed.type === 'hello') {
          this.currentStatus = { state: 'ready', health: parsed.health };
        }
        this.events.emit(parsed.type, parsed);
      } catch {
        // ignore malformed event
      }
    });
    return res;
  }

  disconnect(): void {
    this.ws?.close();
    this.ws = null;
  }

  private request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request(
        {
          hostname: this.host,
          port: this.port,
          path,
          method,
          headers: {
            Host: `${this.host}:${this.port}`,
            Authorization: `Bearer ${this.token}`,
            ...(payload !== undefined
              ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const status = res.statusCode ?? 0;
            if (status >= 200 && status < 300) {
              try {
                resolve(text ? (JSON.parse(text) as T) : ({} as T));
              } catch (err) {
                reject(new HelperError('INTERNAL', `Invalid JSON from helper: ${String(err)}`, status));
              }
              return;
            }
            let code: HelperErrorCode =
              status === 401
                ? 'UNAUTHORIZED'
                : status === 403
                  ? 'FORBIDDEN'
                  : status === 404
                    ? 'NOT_FOUND'
                    : status === 409
                      ? 'CONFLICT'
                      : 'INTERNAL';
            let message = `Helper HTTP ${status}`;
            let details: Record<string, unknown> | undefined;
            try {
              const parsed = JSON.parse(text) as {
                error?: { code?: HelperErrorCode; message?: string; details?: Record<string, unknown> };
              };
              if (parsed.error?.code) code = parsed.error.code;
              if (parsed.error?.message) message = parsed.error.message;
              if (parsed.error?.details) details = parsed.error.details;
            } catch {
              // ignore non-JSON body
            }
            reject(new HelperError(code, message, status, details));
          });
        },
      );
      req.on('error', (err) => {
        reject(new HelperError('UNREACHABLE', err.message));
      });
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }

  async start(): Promise<HealthInfo> {
    const h = await this.health();
    if (!this.ws) {
      await this.connectEvents();
    }
    return h;
  }

  async health(): Promise<HealthInfo> {
    const h = await this.request<HealthInfo>('GET', '/v1/health');
    if (h.protocol !== 1) {
      throw new HelperError('UNSUPPORTED', `Helper protocol mismatch: expected 1, got ${String(h.protocol)}`);
    }
    this.currentStatus = { state: 'ready', health: h };
    return h;
  }

  models(): Promise<ModelInfo[]> {
    return this.request<ModelInfo[]>('GET', '/v1/models');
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
      const cleanup = (): void => {
        for (const u of unsubs) u();
        unsubs.length = 0;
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
          if (e.jobId !== jobId || settled) return;
          settled = true;
          cleanup();
          void this.request<R>('GET', `/v1/jobs/${encodeURIComponent(jobId)}/result`).then(
            resolveResult,
            rejectResult,
          );
        }),
      );
      unsubs.push(
        this.on('job.failed', (e) => {
          if (e.jobId !== jobId || settled) return;
          settled = true;
          cleanup();
          rejectResult(new HelperError((e.error.code as HelperErrorCode) ?? 'INTERNAL', e.error.message));
        }),
      );
      unsubs.push(
        this.on('job.cancelled', (e) => {
          if (e.jobId !== jobId || settled) return;
          settled = true;
          cleanup();
          rejectResult(new HelperError('CANCELLED', 'Job cancelled'));
        }),
      );

      const handle: JobHandle<R> = {
        jobId,
        progress$: {
          subscribe: (fn) => progressBus.on('p', fn),
        },
        ...(partialBus
          ? {
              partial$: {
                subscribe: (fn: (s: TranscriptSegmentWire[]) => void) => partialBus.on('s', fn),
              },
            }
          : {}),
        result,
        cancel: async () => {
          await this.request('POST', `/v1/jobs/${encodeURIComponent(jobId)}/cancel`, {});
        },
      };
      return handle;
    });
  }

  downloadModel(id: ModelId): Promise<JobHandle<void>> {
    return this.startJob<void>('/v1/models/download', { id });
  }

  importModel(id: ModelId, path: string): Promise<ModelInfo> {
    return this.request<ModelInfo>('POST', '/v1/models/import', { id, path });
  }

  async deleteModel(id: ModelId): Promise<void> {
    await this.request('DELETE', `/v1/models/${encodeURIComponent(id)}`);
  }

  transcribe(r: TranscribeRequest): Promise<JobHandle<TranscriptJson>> {
    return this.startJob<TranscriptJson>('/v1/jobs/transcribe', r, true);
  }

  silence(r: SilenceRequest): Promise<JobHandle<SilenceResult>> {
    return this.startJob<SilenceResult>('/v1/jobs/silence', r);
  }

  peaks(audio: AudioSource, pointsPerSecond: number): Promise<JobHandle<{ peaks: number[]; rms: number[] }>> {
    return this.startJob<{ peaks: number[]; rms: number[] }>('/v1/jobs/peaks', { audio, pointsPerSecond });
  }

  track(r: TrackRequest): Promise<JobHandle<TrackResult>> {
    return this.startJob<TrackResult>('/v1/jobs/track', r);
  }

  renderAudio(audio: AudioSource, outPath: string): Promise<JobHandle<{ path: string }>> {
    return this.startJob<{ path: string }>('/v1/jobs/render-audio', {
      audio,
      outPath,
      sampleRate: 48000,
      channels: 2,
    });
  }

  analyzeImage(path: string, op: 'alphaBounds' | 'histogram' | 'bannerDetect'): Promise<JobHandle<unknown>> {
    return this.startJob<unknown>('/v1/jobs/analyze-image', { path, op });
  }

  probe(path: string): Promise<MediaProbe> {
    return this.request<MediaProbe>('POST', '/v1/media/probe', { path });
  }

  sourceFrame(
    path: string,
    timeSec: number,
    outPath: string,
    maxWidth?: number,
  ): Promise<{ path: string; width: number; height: number }> {
    return this.request('POST', '/v1/media/frame', {
      path,
      timeSec,
      outPath,
      ...(maxWidth !== undefined ? { maxWidth } : {}),
    });
  }

  clipboardState(): Promise<{ hasImage: boolean; formats: string[]; width?: number; height?: number }> {
    return this.request('GET', '/v1/clipboard/state');
  }

  async clipboardImage(
    dir: string,
    basename: string,
  ): Promise<{ path: string; width: number; height: number } | null> {
    try {
      return await this.request('POST', '/v1/clipboard/image', { dir, basename });
    } catch (err) {
      if (err instanceof HelperError && err.code === 'NOT_FOUND') return null;
      throw err;
    }
  }

  setHotkeys(bindings: HotkeyBinding[]): Promise<{ registered: string[]; failed: { id: string; reason: string }[] }> {
    return this.request('PUT', '/v1/hotkeys', { bindings });
  }

  async setSmartPaste(enabled: boolean, accelerator: 'Ctrl+V' | 'Ctrl+Cmd+V' = 'Ctrl+V'): Promise<void> {
    await this.request('PUT', '/v1/smart-paste', { enabled, accelerator });
  }

  focus(): Promise<FocusInfo> {
    return this.request('GET', '/v1/focus');
  }

  async fonts(): Promise<{ family: string; styles: string[] }[]> {
    const res = await this.request<{ families: { family: string; styles: string[] }[] }>('GET', '/v1/fonts');
    return res.families;
  }

  async keystroke(accelerator: string): Promise<void> {
    await this.request('POST', '/v1/input/keystroke', { accelerator });
  }

  permissions(): Promise<{ accessibility: 'granted' | 'denied' | 'not-required' }> {
    return this.request('GET', '/v1/permissions');
  }

  async promptAccessibility(): Promise<void> {
    await this.request('POST', '/v1/permissions/accessibility/prompt', {});
  }

  async registerUriScheme(): Promise<boolean> {
    const res = await this.request<{ registered: boolean }>('POST', '/v1/uri/register', {});
    return res.registered;
  }

  controlSurface(
    op: 'command' | 'play' | 'stop' | 'list',
    commandId?: string,
  ): Promise<{ executed: boolean; commands?: string[] }> {
    return this.request('POST', '/v1/cs/request', { op, ...(commandId ? { commandId } : {}) });
  }

  async registerMcpRegistry(registry: McpRegistry): Promise<void> {
    await this.request('PUT', '/v1/mcp/registry', registry);
  }

  async sendMcpResponse(payload: { callId: string; result?: unknown; error?: unknown }): Promise<void> {
    await this.request('POST', '/v1/mcp/response', payload);
  }

  async sendMcpProgress(payload: {
    callId: string;
    progress: number;
    total?: number;
    message?: string;
  }): Promise<void> {
    await this.request('POST', '/v1/mcp/progress', payload);
  }

  on<T extends HelperEvent['type']>(
    type: T,
    fn: (e: Extract<HelperEvent, { type: T }>) => void,
  ): () => void {
    return this.events.on(type, fn as (e: HelperEvent) => void);
  }
}
