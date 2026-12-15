// spec: ARCHITECTURE §4.7, MCP_INTEGRATION §3.2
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
} from './helper-types';

export interface HelperStatus {
  state: 'stopped' | 'starting' | 'ready' | 'error';
  health?: HealthInfo;
  error?: string;
}

export interface Subscribable<T> {
  subscribe(fn: (v: T) => void): () => void;
}

export interface JobHandle<R> {
  jobId: string;
  progress$: Subscribable<{ progress: number; stage: string; etaMs?: number }>;
  partial$?: Subscribable<TranscriptSegmentWire[]>;
  result: Promise<R>;
  cancel(): Promise<void>;
}

export interface HelperApi {
  status(): HelperStatus;
  start(): Promise<HealthInfo>;
  health(): Promise<HealthInfo>;
  models(): Promise<ModelInfo[]>;
  downloadModel(id: ModelId): Promise<JobHandle<void>>;
  importModel(id: ModelId, path: string): Promise<ModelInfo>;
  deleteModel?(id: ModelId): Promise<void>;
  transcribe(r: TranscribeRequest): Promise<JobHandle<TranscriptJson>>;
  silence(r: SilenceRequest): Promise<JobHandle<SilenceResult>>;
  peaks(a: AudioSource, pps: number): Promise<JobHandle<{ peaks: number[]; rms: number[] }>>;
  track(r: TrackRequest): Promise<JobHandle<TrackResult>>;
  renderAudio(a: AudioSource, outPath: string): Promise<JobHandle<{ path: string }>>;
  analyzeImage(path: string, op: 'alphaBounds' | 'histogram' | 'bannerDetect'): Promise<JobHandle<unknown>>;
  probe(path: string): Promise<MediaProbe>;
  sourceFrame(
    path: string,
    timeSec: number,
    outPath: string,
    maxWidth?: number,
  ): Promise<{ path: string; width: number; height: number }>;
  clipboardState(): Promise<{ hasImage: boolean; formats: string[]; width?: number; height?: number }>;
  clipboardImage(dir: string, basename: string): Promise<{ path: string; width: number; height: number } | null>;
  setHotkeys(b: HotkeyBinding[]): Promise<{ registered: string[]; failed: { id: string; reason: string }[] }>;
  setSmartPaste(enabled: boolean, accelerator?: 'Ctrl+V' | 'Ctrl+Cmd+V'): Promise<void>;
  focus(): Promise<FocusInfo>;
  fonts(): Promise<{ family: string; styles: string[] }[]>;
  keystroke(accelerator: string): Promise<void>;
  permissions(): Promise<{ accessibility: 'granted' | 'denied' | 'not-required' }>;
  promptAccessibility(): Promise<void>;
  registerUriScheme(): Promise<boolean>;
  controlSurface(
    op: 'command' | 'play' | 'stop' | 'list',
    commandId?: string,
  ): Promise<{ executed: boolean; commands?: string[] }>;
  registerMcpRegistry?(registry: McpRegistry): Promise<void>;
  sendMcpResponse?(payload: { callId: string; result?: unknown; error?: unknown }): Promise<void>;
  sendMcpProgress?(payload: { callId: string; progress: number; total?: number; message?: string }): Promise<void>;
  on<T extends HelperEvent['type']>(
    type: T,
    fn: (e: Extract<HelperEvent, { type: T }>) => void,
  ): () => void;
}
