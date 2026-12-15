// spec: ARCHITECTURE §4.5, MCP_INTEGRATION §3.2
import { type AudioEdl } from './host-types';

export interface HealthInfo {
  name: 'TextherHelper';
  version: string;
  protocol: 1;
  pid: number;
  startedAt: string;
  platform: 'win-x64' | 'macos-arm64' | 'macos-x64';
  backends: { cpu: true; vulkan: boolean; metal: boolean; accelerate: boolean };
  gpus: { name: string; backend: 'vulkan' | 'metal'; vramMB?: number }[];
  whisper: { version: string };
  resident: boolean;
}

export type ModelId = 'whisper-large-v3-turbo-q5_0' | 'whisper-large-v3-q5_0' | 'silero-vad-v5.1.2';

export interface ModelInfo {
  id: ModelId;
  file: string;
  sizeBytes: number;
  present: boolean;
  verified: boolean | 'unknown-hash';
  path?: string;
}

export type AudioSource =
  | { kind: 'file'; path: string; startSec?: number; endSec?: number; stream?: number }
  | { kind: 'edl'; edl: AudioEdl };

export interface TranscriptWordWire {
  text: string;
  start: number;
  end: number;
  p: number;
  lead?: string;
  trail?: string;
}

export interface TranscriptSegmentWire {
  id: number;
  start: number;
  end: number;
  text: string;
  words: TranscriptWordWire[];
}

export interface TranscriptJson {
  version: 1;
  language: string;
  model: 'fast' | 'precise';
  durationSec: number;
  createdAt: string;
  segments: TranscriptSegmentWire[];
}

export interface TranscribeRequest {
  audio: AudioSource;
  model: 'fast' | 'precise';
  language: 'auto' | string;
  task: 'transcribe' | 'translate';
  vad: {
    enabled: boolean;
    threshold: number;
    minSpeechMs: number;
    minSilenceMs: number;
    speechPadMs: number;
  };
  wordTimestamps: true;
  initialPrompt?: string;
  device: 'auto' | 'cpu' | 'gpu';
  threads?: number;
  beamSize?: number;
  emitPartial: boolean;
}

export interface SilenceRequest {
  audio: AudioSource;
  thresholdDb: number | 'auto';
  minSilenceMs: number;
  hopMs: 10;
  detectBreaths: boolean;
  breathMinMs: 120;
  breathMaxMs: 800;
  useVad: boolean;
}

export interface SilenceRange {
  startSec: number;
  endSec: number;
  kind: 'silence' | 'breath';
  meanDb: number;
  confidence: number;
}

export interface SilenceResult {
  durationSec: number;
  noiseFloorDb: number;
  thresholdDb: number;
  ranges: SilenceRange[];
  envelope: { hopMs: number; db: number[] };
}

export interface TrackRequest {
  video:
    | { kind: 'file'; path: string; stream?: number }
    | { kind: 'pngSequence'; dir: string; pattern: string; fps: number };
  startSec: number;
  endSec: number;
  fps: number;
  direction: 'forward' | 'backward' | 'both';
  mode: 'point' | 'planar' | 'stabilize';
  roi: { x: number; y: number; w: number; h: number };
  quad?: [number, number][];
  params: {
    maxFeatures: number;
    winSize: number;
    pyramidLevels: number;
    fbErrorPx: number;
    ransacPx: number;
    analysisWidth: number;
  };
}

export interface TrackFrame {
  frame: number;
  timeSec: number;
  ok: boolean;
  confidence: number;
  point?: [number, number];
  quad?: [number, number][];
  similarity?: { tx: number; ty: number; rot: number; scale: number };
  homography?: number[];
}

export interface TrackResult {
  fps: number;
  frames: TrackFrame[];
  lostAtFrame?: number;
}

export interface MediaProbe {
  path: string;
  durationSec: number;
  videoStreams: number;
  audioStreams: number;
  width?: number;
  height?: number;
  fps?: number;
  sampleRate?: number;
  decodableBy: ('mf' | 'avf' | 'miniaudio')[];
}

export interface HotkeyBinding {
  id: string;
  accelerator: string;
  scope: 'adobe-foreground' | 'premiere-foreground' | 'global';
}

export type AdobeAppId =
  | 'premiere'
  | 'aftereffects'
  | 'photoshop'
  | 'illustrator'
  | 'audition'
  | 'mediaencoder';

export interface FocusInfo {
  app: AdobeAppId | 'other';
  processName: string;
  pid: number;
  title?: string;
  since: string;
  idleSec: number;
}

export interface JobStatus {
  jobId: string;
  kind: string;
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;
  stage?: string;
  etaMs?: number;
  error?: { code: string; message: string };
}

export interface McpClientInfo {
  name: string;
  version?: string;
}

export interface McpRegistry {
  registryVersion: number;
  serverInfo?: { name: string; version: string };
  instructions?: string;
  tools: unknown[];
  resources: unknown[];
  resourceTemplates?: unknown[];
  prompts: unknown[];
}

export type HelperEvent =
  | { type: 'hello'; health: HealthInfo }
  | { type: 'job.progress'; jobId: string; progress: number; stage: string; etaMs?: number }
  | { type: 'job.partial'; jobId: string; segments: TranscriptSegmentWire[] }
  | { type: 'job.done'; jobId: string }
  | { type: 'job.failed'; jobId: string; error: { code: string; message: string } }
  | { type: 'job.cancelled'; jobId: string }
  | { type: 'hotkey'; id: string }
  | { type: 'deeplink'; url: string }
  | { type: 'focus.changed'; focus: FocusInfo }
  | { type: 'paste.request'; accelerator: string }
  | { type: 'log'; level: 'warn' | 'error'; message: string }
  | { type: 'mcp.request'; callId: string; client: McpClientInfo; tool: string; arguments: unknown }
  | { type: 'mcp.cancel'; callId: string }
  | { type: 'mcp.progress'; callId: string; progress: number; total?: number; message?: string }
  | { type: 'mcp.registryChanged'; registryVersion: number };
