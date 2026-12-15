// spec: FEATURES §15.3
import type { FrameRate } from '../time/framerate';
import { evalCubicBezier, type CubicBezier } from './bezier';
import { isLinearCurve } from './curves';

export type BakeDensity = '1f' | '2f' | 'adaptive';
export type BakeValue = number | [number, number];

export interface BakedKey {
  ticks: bigint;
  value: BakeValue;
  interp: 'linear';
}

export interface BakeSegmentOptions {
  t0Ticks: bigint;
  v0: BakeValue;
  t1Ticks: bigint;
  v1: BakeValue;
  curve: CubicBezier;
  frameRate: FrameRate;
  density?: BakeDensity;
  /** Fraction of value delta allowed in adaptive mode (default 0.005 = 0.5%). */
  adaptiveTolerance?: number;
}

export interface BakeResult {
  keys: BakedKey[];
  warnings: string[];
  exceededLimit: boolean;
}

export const MAX_BAKE_KEYS_PER_PARAM = 2000;

function cloneVal(v: BakeValue): BakeValue {
  return Array.isArray(v) ? [v[0], v[1]] : v;
}

function lerpVal(v0: BakeValue, v1: BakeValue, y: number): BakeValue {
  if (Array.isArray(v0) && Array.isArray(v1)) {
    return [v0[0] + (v1[0] - v0[0]) * y, v0[1] + (v1[1] - v0[1]) * y];
  }
  const a = Array.isArray(v0) ? v0[0] : v0;
  const b = Array.isArray(v1) ? v1[0] : v1;
  return a + (b - a) * y;
}

function valueDeltaMagnitude(v0: BakeValue, v1: BakeValue): number {
  if (Array.isArray(v0) && Array.isArray(v1)) {
    return Math.max(Math.abs(v1[0] - v0[0]), Math.abs(v1[1] - v0[1]));
  }
  const a = Array.isArray(v0) ? v0[0] : v0;
  const b = Array.isArray(v1) ? v1[0] : v1;
  return Math.abs(b - a);
}

function valueError(actual: BakeValue, approx: BakeValue): number {
  if (Array.isArray(actual) && Array.isArray(approx)) {
    return Math.max(Math.abs(actual[0] - approx[0]), Math.abs(actual[1] - approx[1]));
  }
  const a = Array.isArray(actual) ? actual[0] : actual;
  const b = Array.isArray(approx) ? approx[0] : approx;
  return Math.abs(a - b);
}

/**
 * Bakes a single keyframe segment (t0, v0) -> (t1, v1) with cubic-Bézier `curve`
 * into linear keyframes (FEATURES §15.3).
 */
export function bakeSegment(opts: BakeSegmentOptions): BakeResult {
  const { t0Ticks, v0, t1Ticks, v1, curve, frameRate } = opts;
  const density: BakeDensity = opts.density ?? '1f';
  const adaptiveTolerance = opts.adaptiveTolerance ?? 0.005;
  const warnings: string[] = [];

  if (t1Ticks <= t0Ticks) {
    return {
      keys: [{ ticks: t0Ticks, value: cloneVal(v0), interp: 'linear' }],
      warnings,
      exceededLimit: false,
    };
  }

  const deltaMag = valueDeltaMagnitude(v0, v1);
  // Linear curve or zero delta only needs exact endpoints
  if (isLinearCurve(curve) || deltaMag === 0) {
    return {
      keys: [
        { ticks: t0Ticks, value: cloneVal(v0), interp: 'linear' },
        { ticks: t1Ticks, value: cloneVal(v1), interp: 'linear' },
      ],
      warnings,
      exceededLimit: false,
    };
  }

  const tpf = frameRate.ticksPerFrame;
  const durationTicks = t1Ticks - t0Ticks;
  const durationNum = Number(durationTicks);

  const sampleAtTicks = (t: bigint): BakedKey => {
    if (t <= t0Ticks) return { ticks: t0Ticks, value: cloneVal(v0), interp: 'linear' };
    if (t >= t1Ticks) return { ticks: t1Ticks, value: cloneVal(v1), interp: 'linear' };
    const u = Number(t - t0Ticks) / durationNum;
    const y = evalCubicBezier(u, curve);
    return { ticks: t, value: lerpVal(v0, v1, y), interp: 'linear' };
  };

  // Build candidate intermediate frame ticks strictly inside (t0Ticks, t1Ticks)
  const firstFrameIdx = t0Ticks / tpf + 1n;
  const lastFrameIdx = (t1Ticks - 1n) / tpf;

  const keys: BakedKey[] = [{ ticks: t0Ticks, value: cloneVal(v0), interp: 'linear' }];

  if (lastFrameIdx >= firstFrameIdx) {
    if (density === '1f' || density === '2f') {
      const step = density === '2f' ? 2n : 1n;
      for (let f = firstFrameIdx; f <= lastFrameIdx; f += step) {
        const ticks = f * tpf;
        if (ticks > t0Ticks && ticks < t1Ticks) {
          keys.push(sampleAtTicks(ticks));
        }
      }
    } else {
      // Adaptive recursive midpoint insertion on integer frame grid (max 1 key per frame)
      const absTol = adaptiveTolerance * deltaMag;
      const frameTicks: bigint[] = [];
      for (let f = firstFrameIdx; f <= lastFrameIdx; f += 1n) {
        const ticks = f * tpf;
        if (ticks > t0Ticks && ticks < t1Ticks) {
          frameTicks.push(ticks);
        }
      }

      if (frameTicks.length > 0) {
        const allTicks = [t0Ticks, ...frameTicks, t1Ticks];
        const allSamples = allTicks.map(sampleAtTicks);
        const keepIndices = new Set<number>([0, allSamples.length - 1]);

        const subdivide = (loIdx: number, hiIdx: number): void => {
          if (hiIdx - loIdx <= 1) return;
          const a = allSamples[loIdx]!;
          const b = allSamples[hiIdx]!;
          const span = Number(b.ticks - a.ticks);
          if (span <= 0) return;

          let worstIdx = -1;
          let worstErr = -1;
          for (let idx = loIdx + 1; idx < hiIdx; idx++) {
            const sample = allSamples[idx]!;
            const frac = Number(sample.ticks - a.ticks) / span;
            const linApprox = lerpVal(a.value, b.value, frac);
            const errMag = valueError(sample.value, linApprox);
            if (errMag > worstErr) {
              worstErr = errMag;
              worstIdx = idx;
            }
          }

          if (worstIdx !== -1 && worstErr > absTol) {
            keepIndices.add(worstIdx);
            subdivide(loIdx, worstIdx);
            subdivide(worstIdx, hiIdx);
          }
        };

        subdivide(0, allSamples.length - 1);

        const sortedIndices = [...keepIndices].sort((a, b) => a - b);
        for (let i = 1; i < sortedIndices.length - 1; i++) {
          const sample = allSamples[sortedIndices[i]!]!;
          keys.push(sample);
        }
      }
    }
  }

  keys.push({ ticks: t1Ticks, value: cloneVal(v1), interp: 'linear' });

  const exceededLimit = keys.length > MAX_BAKE_KEYS_PER_PARAM;
  if (exceededLimit) {
    warnings.push(
      `Baked ${keys.length} keyframes exceeds recommended limit of ${MAX_BAKE_KEYS_PER_PARAM} keys per parameter`,
    );
  }

  return { keys, warnings, exceededLimit };
}

/**
 * Bakes a sequence of consecutive segments into one monotonic deduplicated keyframe list.
 */
export function bakeSegments(
  segments: readonly BakeSegmentOptions[],
): BakeResult {
  const allKeys: BakedKey[] = [];
  const warnings: string[] = [];

  for (const seg of segments) {
    const res = bakeSegment(seg);
    warnings.push(...res.warnings);
    for (const key of res.keys) {
      const prev = allKeys[allKeys.length - 1];
      if (prev && prev.ticks === key.ticks) {
        allKeys[allKeys.length - 1] = key;
      } else if (!prev || key.ticks > prev.ticks) {
        allKeys.push(key);
      }
    }
  }

  const exceededLimit = allKeys.length > MAX_BAKE_KEYS_PER_PARAM;
  if (exceededLimit && !warnings.some((w) => w.includes(String(MAX_BAKE_KEYS_PER_PARAM)))) {
    warnings.push(
      `Total baked keyframes (${allKeys.length}) exceeds limit of ${MAX_BAKE_KEYS_PER_PARAM} keys per parameter`,
    );
  }

  return { keys: allKeys, warnings, exceededLimit };
}
