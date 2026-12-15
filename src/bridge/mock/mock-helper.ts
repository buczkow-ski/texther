// spec: ARCHITECTURE §8.1 (deterministic in-process MockHelper with progress, cancel, failNext, fixtures)
import { createEventEmitter } from '../../core/util/events';
import { createIdFactory } from '../../core/util/ids';
import { mulberry32 } from '../../core/util/prng';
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
import { MemoryFileSystem } from './ppro-dom/fs';

const SAMPLE_PL_WORDS = [
  'Cześć', 'wszystkim', 'w', 'dzisiejszym', 'odcinku', 'pokażę', 'wam', 'jak', 'szybko', 'zmontować',
  'materiał', 'w', 'Premiere', 'Pro', 'bez', 'zbędnego', 'klikania.', 'Zobaczcie', 'na', 'ekranie',
  'jak', 'działają', 'napisy', 'oraz', 'wycinanie', 'ciszy', 'w', '5', 'min.',
];

const SAMPLE_EN_WORDS = [
  'Welcome', 'back', 'everyone', 'today', 'we', 'are', 'editing', 'a', 'video', 'inside',
  'Premiere', 'Pro', 'with', 'offline', 'captions', 'and', 'instant', 'silence', 'removal.',
  'Everything', 'runs', 'locally', 'with', 'zero', 'telemetry.',
];

export class MockHelper implements HelperApi {
  private state: HelperStatus;
  private readonly fs: MemoryFileSystem;
  private readonly events = createEventEmitter<Record<HelperEvent['type'], HelperEvent>>();
  private readonly ids = createIdFactory(1337);
  private latencyMs = 20;
  private nextError: HelperErrorCode | null = null;
  private clipboardPng: { bytes: Uint8Array; width: number; height: number } | null = null;
  private currentFocus: FocusInfo = {
    app: 'premiere',
    processName: 'Adobe Premiere Pro.exe',
    pid: 4242,
    title: 'Texther Mock Project',
    since: '2026-12-02T00:00:00.000Z',
    idleSec: 0,
  };
  private installedModels = new Map<ModelId, ModelInfo>([
    [
      'whisper-large-v3-turbo-q5_0',
      {
        id: 'whisper-large-v3-turbo-q5_0',
        file: 'ggml-large-v3-turbo-q5_0.bin',
        sizeBytes: 574000000,
        present: true,
        verified: true,
        path: '/models/ggml-large-v3-turbo-q5_0.bin',
      },
    ],
    [
      'whisper-large-v3-q5_0',
      {
        id: 'whisper-large-v3-q5_0',
        file: 'ggml-large-v3-q5_0.bin',
        sizeBytes: 1080000000,
        present: false,
        verified: 'unknown-hash',
      },
    ],
    [
      'silero-vad-v5.1.2',
      {
        id: 'silero-vad-v5.1.2',
        file: 'ggml-silero-v5.1.2.bin',
        sizeBytes: 910000,
        present: true,
        verified: true,
        path: '/models/ggml-silero-v5.1.2.bin',
      },
    ],
  ]);
  private customTranscriptFixture: TranscriptJson | null = null;
  private mcpRegistry: McpRegistry | null = null;

  constructor(opts?: { fs?: MemoryFileSystem; latencyMs?: number; startReady?: boolean }) {
    this.fs = opts?.fs ?? new MemoryFileSystem();
    this.latencyMs = opts?.latencyMs ?? 15;
    const health = this.buildHealth();
    this.state = opts?.startReady === false ? { state: 'stopped' } : { state: 'ready', health };
  }

  private buildHealth(): HealthInfo {
    return {
      name: 'TextherHelper',
      version: '0.1.0',
      protocol: 1,
      pid: 9999,
      startedAt: '2026-12-02T00:00:00.000Z',
      platform: 'win-x64',
      backends: { cpu: true, vulkan: true, metal: false, accelerate: false },
      gpus: [{ name: 'Mock Vulkan GPU', backend: 'vulkan', vramMB: 8192 }],
      whisper: { version: '1.7.6' },
      resident: false,
    };
  }

  setLatency(ms: number): void {
    this.latencyMs = Math.max(0, ms);
  }

  failNext(code: HelperErrorCode): void {
    this.nextError = code;
  }

  setTranscriptFixture(t: TranscriptJson | null): void {
    this.customTranscriptFixture = t;
  }

  setClipboardImage(width = 1280, height = 720): void {
    this.clipboardPng = {
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      width,
      height,
    };
  }

  clearClipboardImage(): void {
    this.clipboardPng = null;
  }

  setFocus(focus: FocusInfo): void {
    this.currentFocus = focus;
    this.events.emit('focus.changed', { type: 'focus.changed', focus });
  }

  emitEvent(ev: HelperEvent): void {
    this.events.emit(ev.type, ev);
  }

  setModelPresent(id: ModelId, present: boolean): void {
    const info = this.installedModels.get(id);
    if (info) {
      this.installedModels.set(id, { ...info, present });
    }
  }

  getMcpRegistry(): McpRegistry | null {
    return this.mcpRegistry;
  }

  private checkReady(): void {
    if (this.nextError) {
      const code = this.nextError;
      this.nextError = null;
      throw new HelperError(code, `Simulated error: ${code}`);
    }
    if (this.state.state !== 'ready') {
      throw new HelperError('UNREACHABLE', 'MockHelper is stopped');
    }
  }

  status(): HelperStatus {
    return this.state;
  }

  async start(): Promise<HealthInfo> {
    const health = this.buildHealth();
    this.state = { state: 'ready', health };
    this.events.emit('hello', { type: 'hello', health });
    return health;
  }

  stop(): void {
    this.state = { state: 'stopped' };
  }

  async health(): Promise<HealthInfo> {
    this.checkReady();
    return this.state.health ?? this.buildHealth();
  }

  async models(): Promise<ModelInfo[]> {
    this.checkReady();
    return [...this.installedModels.values()];
  }

  private runJob<R>(
    stageName: string,
    compute: () => R,
    emitPartialSegments?: () => TranscriptSegmentWire[],
  ): Promise<JobHandle<R>> {
    this.checkReady();
    const jobId = this.ids.next('j');
    const progressBus = createEventEmitter<{ p: { progress: number; stage: string; etaMs?: number } }>();
    const partialBus = emitPartialSegments ? createEventEmitter<{ s: TranscriptSegmentWire[] }>() : null;
    let cancelled = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let resolveFn!: (v: R) => void;
    let rejectFn!: (e: unknown) => void;

    const result = new Promise<R>((res, rej) => {
      resolveFn = res;
      rejectFn = rej;
    });

    const step = (idx: number): void => {
      if (cancelled || settled) return;
      if (idx <= 2) {
        const progress = idx / 3;
        const p = { progress, stage: stageName, etaMs: Math.max(0, (3 - idx) * this.latencyMs) };
        progressBus.emit('p', p);
        this.events.emit('job.progress', { type: 'job.progress', jobId, ...p });
        if (idx === 2 && partialBus && emitPartialSegments) {
          const segs = emitPartialSegments();
          partialBus.emit('s', segs);
          this.events.emit('job.partial', { type: 'job.partial', jobId, segments: segs });
        }
        timer = setTimeout(() => step(idx + 1), this.latencyMs);
      } else {
        settled = true;
        try {
          const out = compute();
          this.events.emit('job.done', { type: 'job.done', jobId });
          resolveFn(out);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.events.emit('job.failed', { type: 'job.failed', jobId, error: { code: 'INTERNAL', message: msg } });
          rejectFn(err);
        }
      }
    };

    timer = setTimeout(() => step(1), this.latencyMs);

    const handle: JobHandle<R> = {
      jobId,
      progress$: { subscribe: (fn) => progressBus.on('p', fn) },
      ...(partialBus ? { partial$: { subscribe: (fn) => partialBus.on('s', fn) } } : {}),
      result,
      cancel: async () => {
        if (settled) return;
        cancelled = true;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        this.events.emit('job.cancelled', { type: 'job.cancelled', jobId });
        rejectFn(new HelperError('CANCELLED', 'Job cancelled'));
      },
    };
    return Promise.resolve(handle);
  }

  downloadModel(id: ModelId): Promise<JobHandle<void>> {
    return this.runJob<void>('downloading', () => {
      const info = this.installedModels.get(id);
      if (info) {
        this.installedModels.set(id, { ...info, present: true, verified: true, path: `/models/${info.file}` });
      }
    });
  }

  async importModel(id: ModelId, path: string): Promise<ModelInfo> {
    this.checkReady();
    const info = this.installedModels.get(id);
    if (!info) throw new HelperError('NOT_FOUND', `Unknown model: ${id}`);
    const updated: ModelInfo = { ...info, present: true, verified: 'unknown-hash', path };
    this.installedModels.set(id, updated);
    return updated;
  }

  async deleteModel(id: ModelId): Promise<void> {
    this.checkReady();
    const info = this.installedModels.get(id);
    if (info) this.installedModels.set(id, { ...info, present: false });
  }

  transcribe(r: TranscribeRequest): Promise<JobHandle<TranscriptJson>> {
    const modelId: ModelId =
      r.model === 'precise' ? 'whisper-large-v3-q5_0' : 'whisper-large-v3-turbo-q5_0';
    if (!this.installedModels.get(modelId)?.present) {
      return Promise.reject(new HelperError('MODEL_MISSING', `Model not installed: ${modelId}`));
    }
    const buildTranscript = (): TranscriptJson => {
      if (this.customTranscriptFixture) {
        return this.customTranscriptFixture;
      }
      const isPl = r.language === 'pl';
      const dict = isPl ? SAMPLE_PL_WORDS : SAMPLE_EN_WORDS;
      const words = dict.map((w, i) => ({
        text: w,
        start: Number((i * 0.42 + 0.2).toFixed(3)),
        end: Number((i * 0.42 + 0.56).toFixed(3)),
        p: 0.94,
      }));
      const mid = Math.floor(words.length / 2);
      const seg1Words = words.slice(0, mid);
      const seg2Words = words.slice(mid);
      return {
        version: 1,
        language: r.language === 'auto' ? 'en' : r.language,
        model: r.model,
        durationSec: (words[words.length - 1]?.end ?? 10) + 0.5,
        createdAt: '2026-12-02T00:00:00.000Z',
        segments: [
          {
            id: 0,
            start: seg1Words[0]?.start ?? 0,
            end: seg1Words[seg1Words.length - 1]?.end ?? 5,
            text: seg1Words.map((w) => w.text).join(' '),
            words: seg1Words,
          },
          {
            id: 1,
            start: seg2Words[0]?.start ?? 5,
            end: seg2Words[seg2Words.length - 1]?.end ?? 10,
            text: seg2Words.map((w) => w.text).join(' '),
            words: seg2Words,
          },
        ],
      };
    };

    return this.runJob<TranscriptJson>('transcribing', buildTranscript, () => buildTranscript().segments);
  }

  silence(r: SilenceRequest): Promise<JobHandle<SilenceResult>> {
    return this.runJob<SilenceResult>('analyzing-silence', () => {
      const rng = mulberry32(77);
      const durationSec = 20;
      const hopMs = r.hopMs;
      const count = Math.floor((durationSec * 1000) / hopMs);
      const db: number[] = [];
      for (let i = 0; i < count; i++) {
        const sec = (i * hopMs) / 1000;
        const isSilent = (sec >= 3.0 && sec <= 4.4) || (sec >= 10.2 && sec <= 11.8);
        db.push(isSilent ? -56 + rng.next() * 4 : -14 + rng.next() * 6);
      }
      return {
        durationSec,
        noiseFloorDb: -54,
        thresholdDb: r.thresholdDb === 'auto' ? -38 : r.thresholdDb,
        ranges: [
          { startSec: 3.0, endSec: 4.4, kind: 'silence', meanDb: -54, confidence: 0.95 },
          { startSec: 10.2, endSec: 11.8, kind: 'silence', meanDb: -53, confidence: 0.94 },
        ],
        envelope: { hopMs, db },
      };
    });
  }

  peaks(_a: AudioSource, pps: number): Promise<JobHandle<{ peaks: number[]; rms: number[] }>> {
    return this.runJob('computing-peaks', () => {
      const n = Math.max(10, Math.min(2000, Math.round(pps * 10)));
      const peaks = Array.from({ length: n }, (_, i) => Math.abs(Math.sin(i * 0.2)));
      const rms = peaks.map((v) => v * 0.7);
      return { peaks, rms };
    });
  }

  track(r: TrackRequest): Promise<JobHandle<TrackResult>> {
    return this.runJob<TrackResult>('tracking', () => {
      const totalFrames = Math.max(2, Math.round((r.endSec - r.startSec) * r.fps));
      const cx = r.roi.x + r.roi.w / 2;
      const cy = r.roi.y + r.roi.h / 2;
      const frames = [];
      for (let f = 0; f < totalFrames; f++) {
        const t = f / Math.max(1, totalFrames - 1);
        const dx = 0.05 * Math.sin(t * Math.PI);
        const dy = 0.02 * Math.cos(t * Math.PI);
        const baseQuad: [number, number][] = r.quad ?? [
          [r.roi.x, r.roi.y],
          [r.roi.x + r.roi.w, r.roi.y],
          [r.roi.x + r.roi.w, r.roi.y + r.roi.h],
          [r.roi.x, r.roi.y + r.roi.h],
        ];
        frames.push({
          frame: f,
          timeSec: r.startSec + f / r.fps,
          ok: true,
          confidence: 0.96,
          point: [cx + dx, cy + dy] as [number, number],
          quad: baseQuad.map(([qx, qy]) => [qx + dx, qy + dy] as [number, number]),
          similarity: { tx: dx, ty: dy, rot: 0.01 * t, scale: 1 + 0.02 * t },
          homography: [1, 0, dx, 0, 1, dy, 0, 0, 1],
        });
      }
      return { fps: r.fps, frames };
    });
  }

  renderAudio(_a: AudioSource, outPath: string): Promise<JobHandle<{ path: string }>> {
    return this.runJob('rendering-audio', () => {
      this.fs.writeTextSync(outPath, 'RIFF_MOCK_WAV');
      return { path: outPath };
    });
  }

  analyzeImage(path: string, op: 'alphaBounds' | 'histogram' | 'bannerDetect'): Promise<JobHandle<unknown>> {
    return this.runJob(`analyze-${op}`, () => {
      if (op === 'alphaBounds') return { x: 0.1, y: 0.2, w: 0.8, h: 0.6 };
      if (op === 'bannerDetect') return { detected: path.toLowerCase().includes('warp'), label: 'Warp Stabilizer' };
      return { meanLuma: 0.45 };
    });
  }

  async probe(path: string): Promise<MediaProbe> {
    this.checkReady();
    return {
      path,
      durationSec: 60,
      videoStreams: 1,
      audioStreams: 1,
      width: 1920,
      height: 1080,
      fps: 25,
      sampleRate: 48000,
      decodableBy: ['mf', 'miniaudio'],
    };
  }

  async sourceFrame(_path: string, _timeSec: number, outPath: string, maxWidth = 960) {
    this.checkReady();
    this.fs.writeBinarySync(outPath, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    return { path: outPath, width: maxWidth, height: Math.round((maxWidth * 9) / 16) };
  }

  async clipboardState() {
    this.checkReady();
    if (!this.clipboardPng) return { hasImage: false, formats: ['text/plain'] };
    return {
      hasImage: true,
      formats: ['image/png'],
      width: this.clipboardPng.width,
      height: this.clipboardPng.height,
    };
  }

  async clipboardImage(dir: string, basename: string) {
    this.checkReady();
    if (!this.clipboardPng) return null;
    let candidate = this.fs.join(dir, `${basename}.png`);
    let n = 2;
    while (this.fs.existsSync(candidate)) {
      candidate = this.fs.join(dir, `${basename}-${n}.png`);
      n++;
    }
    this.fs.writeBinarySync(candidate, this.clipboardPng.bytes);
    return { path: candidate, width: this.clipboardPng.width, height: this.clipboardPng.height };
  }

  async setHotkeys(bindings: HotkeyBinding[]) {
    this.checkReady();
    return { registered: bindings.map((b) => b.id), failed: [] };
  }

  async setSmartPaste(): Promise<void> {
    this.checkReady();
  }

  async focus(): Promise<FocusInfo> {
    this.checkReady();
    return this.currentFocus;
  }

  async fonts(): Promise<{ family: string; styles: string[] }[]> {
    this.checkReady();
    return [
      { family: 'Montserrat', styles: ['Regular', 'Bold', 'Black'] },
      { family: 'Inter', styles: ['Regular', 'SemiBold', 'Bold'] },
      { family: 'Arial', styles: ['Regular', 'Bold'] },
      { family: 'Segoe UI', styles: ['Regular', 'Bold'] },
    ];
  }

  async keystroke(): Promise<void> {
    this.checkReady();
  }

  async permissions() {
    this.checkReady();
    return { accessibility: 'not-required' as const };
  }

  async promptAccessibility(): Promise<void> {
    this.checkReady();
  }

  async registerUriScheme(): Promise<boolean> {
    this.checkReady();
    return true;
  }

  async controlSurface(op: 'command' | 'play' | 'stop' | 'list') {
    this.checkReady();
    if (op === 'list') return { executed: true, commands: ['cmd.edit.razor', 'cmd.clip.nest'] };
    return { executed: true };
  }

  private mcpResponses = new Map<string, { callId: string; result?: unknown; error?: unknown }>();
  private mcpWaiters = new Map<string, (payload: { callId: string; result?: unknown; error?: unknown }) => void>();

  async registerMcpRegistry(registry: McpRegistry): Promise<void> {
    this.mcpRegistry = registry;
  }

  getRegisteredMcpRegistry(): McpRegistry | null {
    return this.mcpRegistry;
  }

  async sendMcpResponse(payload: { callId: string; result?: unknown; error?: unknown }): Promise<void> {
    this.mcpResponses.set(payload.callId, payload);
    const waiter = this.mcpWaiters.get(payload.callId);
    if (waiter) {
      this.mcpWaiters.delete(payload.callId);
      waiter(payload);
    }
  }

  async sendMcpProgress(): Promise<void> {
    // recorded by helper tests if needed
  }

  invokeMcpFromBroker(req: {
    callId: string;
    client: { name: string; version?: string };
    tool: string;
    arguments: unknown;
  }): Promise<{ callId: string; result?: unknown; error?: unknown }> {
    return new Promise((resolve) => {
      this.mcpWaiters.set(req.callId, resolve);
      this.events.emit('mcp.request', {
        type: 'mcp.request',
        callId: req.callId,
        client: req.client,
        tool: req.tool,
        arguments: req.arguments,
      });
    });
  }

  on<T extends HelperEvent['type']>(
    type: T,
    fn: (e: Extract<HelperEvent, { type: T }>) => void,
  ): () => void {
    return this.events.on(type, fn as (e: HelperEvent) => void);
  }
}
