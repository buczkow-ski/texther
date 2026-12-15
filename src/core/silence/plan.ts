// spec: FEATURES §8.2 (Cut Silence planning: padding, inward frame snap, merge)
import type { TimeSpanSec } from '../model/ids';
import type { FrameRate } from '../time/framerate';
import { secondsToTicks, ticksToSeconds } from '../time/ticks';
import type { SilenceRange } from './envelope';

export interface CutPlanOptions {
  paddingBeforeMs: number; // protects speech attack at end of silence
  paddingAfterMs: number; // protects speech tail at start of silence
  minCutMs: number; // minimum cut duration after padding (default 100)
  keepShorterThanMs: number; // ignore raw silences shorter than this (default 0)
  breathAction: 'cut' | 'lower' | 'mark';
  frameRate: FrameRate;
  range: TimeSpanSec;
}

export interface CutPlan {
  cuts: TimeSpanSec[];
  lowered: TimeSpanSec[];
  marks: TimeSpanSec[];
  removedSec: number;
  newDurationSec: number;
}

function snapSpanInward(startSec: number, endSec: number, frameRate: FrameRate): TimeSpanSec | null {
  if (endSec <= startSec) return null;
  const startTicks = secondsToTicks(startSec, frameRate, 'ceil');
  const endTicks = secondsToTicks(endSec, frameRate, 'floor');
  if (endTicks <= startTicks) return null;
  return {
    start: ticksToSeconds(startTicks),
    end: ticksToSeconds(endTicks),
  };
}

function mergeCloseSpans(spans: TimeSpanSec[], minGapSec: number): TimeSpanSec[] {
  if (spans.length <= 1) return spans;
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TimeSpanSec[] = [{ ...sorted[0]! }];
  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i]!;
    const prev = merged[merged.length - 1]!;
    if (curr.start - prev.end < minGapSec) {
      if (curr.end > prev.end) prev.end = curr.end;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/**
 * Converts detected silence and breath ranges into frame-snapped cut/lower/mark spans.
 * Guarantees:
 * - Cuts never overlap speech after padding (start padded by +paddingAfterMs, end by -paddingBeforeMs)
 * - Clamped to `opts.range`
 * - Start snapped UP (ceil) and end snapped DOWN (floor) to frames
 * - Cuts shorter than `minCutMs` are dropped; cuts closer than 1 frame are merged
 */
export function planCuts(ranges: readonly SilenceRange[], opts: CutPlanOptions): CutPlan {
  const padAfterSec = Math.max(0, opts.paddingAfterMs) * 0.001;
  const padBeforeSec = Math.max(0, opts.paddingBeforeMs) * 0.001;
  const minCutSec = Math.max(0, opts.minCutMs) * 0.001;
  const keepShorterSec = Math.max(0, opts.keepShorterThanMs) * 0.001;
  const rangeStart = Math.max(0, opts.range.start);
  const rangeEnd = Math.max(rangeStart, opts.range.end);
  const oneFrameSec = 1 / opts.frameRate.fps;

  const rawCuts: TimeSpanSec[] = [];
  const rawLowered: TimeSpanSec[] = [];
  const rawMarks: TimeSpanSec[] = [];

  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i]!;
    const rawDuration = r.endSec - r.startSec;
    if (rawDuration <= 0) continue;

    if (r.kind === 'breath') {
      const clampedStart = Math.max(rangeStart, r.startSec);
      const clampedEnd = Math.min(rangeEnd, r.endSec);
      if (clampedEnd <= clampedStart) continue;

      if (opts.breathAction === 'lower') {
        rawLowered.push({ start: clampedStart, end: clampedEnd });
        continue;
      }
      if (opts.breathAction === 'mark') {
        rawMarks.push({ start: clampedStart, end: clampedEnd });
        continue;
      }
      // breathAction === 'cut' falls through to cut pipeline
    }

    if (keepShorterSec > 0 && rawDuration < keepShorterSec) {
      continue;
    }

    const paddedStart = Math.max(rangeStart, r.startSec + padAfterSec);
    const paddedEnd = Math.min(rangeEnd, r.endSec - padBeforeSec);
    if (paddedEnd - paddedStart < minCutSec - 1e-9) {
      continue;
    }

    const snapped = snapSpanInward(paddedStart, paddedEnd, opts.frameRate);
    if (!snapped) continue;
    if (snapped.end - snapped.start < minCutSec - 1e-9) continue;

    rawCuts.push(snapped);
  }

  // Merge cuts closer than 1 frame (with small epsilon for float precision)
  const cuts = mergeCloseSpans(rawCuts, oneFrameSec - 1e-9);
  const lowered = mergeCloseSpans(rawLowered, oneFrameSec - 1e-9);
  const marks = mergeCloseSpans(rawMarks, 1e-6);

  let removedSec = 0;
  for (let i = 0; i < cuts.length; i++) {
    removedSec += cuts[i]!.end - cuts[i]!.start;
  }

  const totalRangeSec = Math.max(0, rangeEnd - rangeStart);
  const newDurationSec = Math.max(0, totalRangeSec - removedSec);

  return {
    cuts,
    lowered,
    marks,
    removedSec,
    newDurationSec,
  };
}
