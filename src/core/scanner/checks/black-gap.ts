// spec: FEATURES §13.1 (Scanner check: black-gap)
import { frameRateFromWire, type FrameRateWire } from '../../time/framerate';
import { formatTicks, parseTicks, ticksToSeconds } from '../../time/ticks';
import { complementIntervals, type TickInterval } from '../intervals';

export interface ScannerClipRef {
  sequenceId: string;
  trackType: 'video' | 'audio';
  trackIndex: number;
  clipIndex: number;
  nodeId: string;
}

export interface ScannerParamInfo {
  index: number;
  displayName: string;
  timeVarying: boolean;
  value?: number | boolean | string | number[];
}

export interface ScannerComponentInfo {
  index: number;
  displayName: string;
  matchName: string;
  params: readonly ScannerParamInfo[];
}

export interface ScannerTransitionInfo {
  name: string;
  matchName?: string;
  startTicks: string;
  endTicks: string;
}

export interface ScannerClipSnapshot {
  ref: ScannerClipRef;
  name: string;
  startTicks: string;
  endTicks: string;
  inTicks: string;
  outTicks: string;
  speed: number;
  reversed: boolean;
  disabled: boolean;
  selected: boolean;
  mediaPath: string | null;
  projectItemNodeId: string | null;
  isSequence: boolean;
  nestedSequenceId?: string;
  isMogrt: boolean;
  isAdjustmentLayer: boolean;
  offline: boolean;
  mediaType: 'video' | 'audio' | 'image' | 'graphic' | 'sequence' | 'other';
  components?: readonly ScannerComponentInfo[];
  transitions?: readonly ScannerTransitionInfo[];
}

export interface ScannerTrackSnapshot {
  index: number;
  name: string;
  muted: boolean;
  locked: boolean;
  solo?: boolean;
  clips: readonly ScannerClipSnapshot[];
  transitions?: readonly ScannerTransitionInfo[];
}

export interface ScannerSequenceSnapshot {
  sequence: {
    sequenceId: string;
    name: string;
    durationTicks: string;
    fps: number;
    width: number;
    height: number;
    isActive: boolean;
    frameRate: FrameRateWire;
    pixelAspect: number;
    audioSampleRate: number;
    zeroPointTicks: string;
    endTicks: string;
  };
  videoTracks: readonly ScannerTrackSnapshot[];
  audioTracks: readonly ScannerTrackSnapshot[];
  playheadTicks: string;
  inOut: { in: string; out: string; isSet: boolean };
}

export type ScannerCheckId =
  | 'black-gap'
  | 'bleed-through'
  | 'warp-unanalyzed'
  | 'morphcut-unanalyzed'
  | 'offline'
  | 'duplicate-footage'
  | 'duplicate-music'
  | 'disabled-clips'
  | 'unrendered-mogrt-fonts';

export type ScannerSeverity = 'error' | 'warning' | 'info';

export interface ScannerFinding {
  key: string;
  checkId: ScannerCheckId;
  severity: ScannerSeverity;
  sequenceId: string;
  sequenceName: string;
  breadcrumb: string[];
  trackName?: string;
  clipNodeId?: string;
  clipName?: string;
  startTicks: string;
  endTicks: string;
  startSec: number;
  endSec: number;
  message: string;
  fixAction?: string;
  meta?: Record<string, unknown>;
}

export interface ScannerCheckContext {
  range: TickInterval;
  nestedSnapshots?: Readonly<Record<string, ScannerSequenceSnapshot>>;
  maxBleedFrames?: number;
  minMusicDurationSec?: number;
  installedFonts?: ReadonlySet<string>;
  contentHashes?: Readonly<Record<string, string>>;
  bannerDetections?: Readonly<Record<string, { detected: boolean; confidence: number }>>;
}

export function checkBlackGaps(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  const rate = frameRateFromWire(snapshot.sequence.frameRate);
  const tpf = rate.ticksPerFrame;

  const videoIntervals: TickInterval[] = [];
  let maxVideoEnd = 0n;

  for (const track of snapshot.videoTracks) {
    for (const clip of track.clips) {
      if (clip.disabled) continue;
      const start = parseTicks(clip.startTicks);
      const end = parseTicks(clip.endTicks);
      if (end > start) {
        videoIntervals.push({ start, end });
        if (end > maxVideoEnd) maxVideoEnd = end;
      }
    }
  }

  if (videoIntervals.length === 0) return [];

  // Clamp upper bound to last enabled video clip end so trailing space after sequence end is ignored
  const effectiveEnd = ctx.range.end < maxVideoEnd ? ctx.range.end : maxVideoEnd;
  if (effectiveEnd <= ctx.range.start) return [];

  const gaps = complementIntervals(videoIntervals, { start: ctx.range.start, end: effectiveEnd });
  const findings: ScannerFinding[] = [];

  for (const gap of gaps) {
    const dur = gap.end - gap.start;
    if (dur < tpf) continue;
    const frames = Number(dur / tpf);
    const startSec = ticksToSeconds(gap.start);
    const endSec = ticksToSeconds(gap.end);
    findings.push({
      key: `black-gap:${snapshot.sequence.sequenceId}:${gap.start.toString()}:${gap.end.toString()}`,
      checkId: 'black-gap',
      severity: 'error',
      sequenceId: snapshot.sequence.sequenceId,
      sequenceName: snapshot.sequence.name,
      breadcrumb: [snapshot.sequence.name],
      startTicks: formatTicks(gap.start),
      endTicks: formatTicks(gap.end),
      startSec,
      endSec,
      message: `Black gap of ${frames} frame${frames === 1 ? '' : 's'} (${(endSec - startSec).toFixed(2)}s)`,
      fixAction: 'close-gap',
      meta: { frames },
    });
  }

  return findings;
}
