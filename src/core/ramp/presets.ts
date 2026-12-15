// spec: FEATURES §16.1, PLAN Phase 11
import { err, ok, type Result } from '../util/result';

export type RampPresetId = 'hit' | 'slow-mo' | 'speed-up' | 'slow-down' | 'burst';

export type CubicBezierTuple = readonly [number, number, number, number];

export const DEFAULT_RAMP_CURVE: CubicBezierTuple = [0.42, 0, 0.58, 1]; // easeInOut cubic

export interface SpeedSegment {
  readonly startSec: number;
  readonly endSec: number;
  readonly startSpeedPct: number;
  readonly endSpeedPct: number;
  readonly kind: 'ramp' | 'hold';
}

export interface SpeedProfile {
  readonly presetId: RampPresetId | 'custom';
  readonly anchorSec: number;
  readonly curve: CubicBezierTuple;
  readonly segments: readonly SpeedSegment[];
}

export interface RampPresetOptions {
  readonly anchorSec: number;
  readonly rangeEndSec?: number;
  /** Scales speed deviations from 100%, clamped to [0.5, 2.0], default 1.0. */
  readonly intensity?: number;
  /** Scales relative durations, clamped to [0.5, 3.0], default 1.0. */
  readonly durationScale?: number;
  readonly curve?: CubicBezierTuple;
}

export interface CustomRampPreset {
  readonly id: string;
  readonly name: string;
  readonly points: readonly { readonly t: number; readonly speed: number }[];
  readonly curve?: CubicBezierTuple;
}

export const RAMP_PRESET_IDS: readonly RampPresetId[] = [
  'hit',
  'slow-mo',
  'speed-up',
  'slow-down',
  'burst',
];

const MIN_SPEED_PCT = 5;
const MAX_SPEED_PCT = 2000;

export function clampIntensity(intensity: number | undefined): number {
  if (intensity === undefined || !Number.isFinite(intensity)) return 1;
  return Math.min(2, Math.max(0.5, intensity));
}

export function clampDurationScale(durationScale: number | undefined): number {
  if (durationScale === undefined || !Number.isFinite(durationScale)) return 1;
  return Math.min(3, Math.max(0.5, durationScale));
}

export function scaleSpeedByIntensity(baseSpeedPct: number, intensity: number): number {
  const scaled = 100 + (baseSpeedPct - 100) * intensity;
  return Math.min(MAX_SPEED_PCT, Math.max(MIN_SPEED_PCT, scaled));
}

/**
 * Builds an absolute-time SpeedProfile for one of the 5 built-in presets (FEATURES §16.1).
 */
export function buildRampProfile(presetId: RampPresetId, opts: RampPresetOptions): SpeedProfile {
  const a = opts.anchorSec;
  const k = clampIntensity(opts.intensity);
  const d = clampDurationScale(opts.durationScale);
  const curve = opts.curve ?? DEFAULT_RAMP_CURVE;

  const s = (pct: number): number => scaleSpeedByIntensity(pct, k);
  const segments: SpeedSegment[] = [];

  switch (presetId) {
    case 'hit': {
      // [a-0.50, a-0.12] 100->300, [a-0.12, a] 300, [a, a+0.60] 25, [a+0.60, a+0.80] 25->100
      const fast = s(300);
      const slow = s(25);
      segments.push(
        { startSec: a - 0.5 * d, endSec: a - 0.12 * d, startSpeedPct: 100, endSpeedPct: fast, kind: 'ramp' },
        { startSec: a - 0.12 * d, endSec: a, startSpeedPct: fast, endSpeedPct: fast, kind: 'hold' },
        { startSec: a, endSec: a + 0.6 * d, startSpeedPct: slow, endSpeedPct: slow, kind: 'hold' },
        { startSec: a + 0.6 * d, endSec: a + 0.8 * d, startSpeedPct: slow, endSpeedPct: 100, kind: 'ramp' },
      );
      break;
    }
    case 'slow-mo': {
      // [a, a+0.15] 100->30, hold 30 until a+1.0, [a+1.0, a+1.15] 30->100
      const slow = s(30);
      segments.push(
        { startSec: a, endSec: a + 0.15 * d, startSpeedPct: 100, endSpeedPct: slow, kind: 'ramp' },
        { startSec: a + 0.15 * d, endSec: a + 1.0 * d, startSpeedPct: slow, endSpeedPct: slow, kind: 'hold' },
        { startSec: a + 1.0 * d, endSec: a + 1.15 * d, startSpeedPct: slow, endSpeedPct: 100, kind: 'ramp' },
      );
      break;
    }
    case 'speed-up': {
      // [a, a+0.2] 100->250, hold 250 until range end, [end-0.2, end] 250->100
      const fast = s(250);
      const rampDur = 0.2 * d;
      const defaultEnd = a + 1.4 * d;
      const rangeEnd = Math.max(a + 2 * rampDur, opts.rangeEndSec ?? defaultEnd);
      const holdEnd = rangeEnd - rampDur;
      segments.push(
        { startSec: a, endSec: a + rampDur, startSpeedPct: 100, endSpeedPct: fast, kind: 'ramp' },
        { startSec: a + rampDur, endSec: holdEnd, startSpeedPct: fast, endSpeedPct: fast, kind: 'hold' },
        { startSec: holdEnd, endSec: rangeEnd, startSpeedPct: fast, endSpeedPct: 100, kind: 'ramp' },
      );
      break;
    }
    case 'slow-down': {
      // [a, a+0.4] 100->40, hold 40 until range end
      const slow = s(40);
      const rampDur = 0.4 * d;
      const rangeEnd = Math.max(a + rampDur + 0.1 * d, opts.rangeEndSec ?? a + 1.4 * d);
      segments.push(
        { startSec: a, endSec: a + rampDur, startSpeedPct: 100, endSpeedPct: slow, kind: 'ramp' },
        { startSec: a + rampDur, endSec: rangeEnd, startSpeedPct: slow, endSpeedPct: slow, kind: 'hold' },
      );
      break;
    }
    case 'burst': {
      // [a-0.15, a] 100->500, [a, a+0.15] 500->100
      const peak = s(500);
      segments.push(
        { startSec: a - 0.15 * d, endSec: a, startSpeedPct: 100, endSpeedPct: peak, kind: 'ramp' },
        { startSec: a, endSec: a + 0.15 * d, startSpeedPct: peak, endSpeedPct: 100, kind: 'ramp' },
      );
      break;
    }
  }

  return {
    presetId,
    anchorSec: a,
    curve,
    segments,
  };
}

/**
 * Converts a user-defined custom ramp preset into an absolute SpeedProfile.
 */
export function buildCustomRampProfile(
  preset: CustomRampPreset,
  opts: RampPresetOptions,
): Result<SpeedProfile, string> {
  if (preset.points.length < 2) {
    return err('Custom ramp preset must have at least 2 points');
  }

  const sorted = [...preset.points].sort((p1, p2) => p1.t - p2.t);
  for (const pt of sorted) {
    if (!Number.isFinite(pt.t) || !Number.isFinite(pt.speed) || pt.speed <= 0) {
      return err('Custom ramp points must have finite time and positive speed');
    }
  }

  const k = clampIntensity(opts.intensity);
  const d = clampDurationScale(opts.durationScale);
  const a = opts.anchorSec;
  const curve = opts.curve ?? preset.curve ?? DEFAULT_RAMP_CURVE;

  const segments: SpeedSegment[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const p0 = sorted[i]!;
    const p1 = sorted[i + 1]!;
    if (p1.t <= p0.t) continue;
    const sp0 = scaleSpeedByIntensity(p0.speed, k);
    const sp1 = scaleSpeedByIntensity(p1.speed, k);
    segments.push({
      startSec: a + p0.t * d,
      endSec: a + p1.t * d,
      startSpeedPct: sp0,
      endSpeedPct: sp1,
      kind: Math.abs(sp1 - sp0) < 1e-9 ? 'hold' : 'ramp',
    });
  }

  if (segments.length === 0) {
    return err('Custom ramp preset has no positive-duration segments');
  }

  return ok({
    presetId: 'custom',
    anchorSec: a,
    curve,
    segments,
  });
}
