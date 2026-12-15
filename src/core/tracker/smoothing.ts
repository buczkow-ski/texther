// spec: FEATURES §14.2, PLAN Phase 11

export interface SimilarityTransform {
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
  readonly scale: number;
}

export interface TrackFrameData {
  readonly frame: number;
  readonly timeSec: number;
  readonly ok: boolean;
  readonly confidence: number;
  readonly point?: readonly [number, number];
  readonly quad?: readonly (readonly [number, number])[];
  readonly similarity?: SimilarityTransform;
  readonly homography?: readonly number[];
}

export const MIN_SMOOTH_WINDOW = 1;
export const MAX_SMOOTH_WINDOW = 15;

export function clampSmoothWindow(winSize: number): number {
  if (!Number.isFinite(winSize)) return MIN_SMOOTH_WINDOW;
  const rounded = Math.round(winSize);
  return Math.min(MAX_SMOOTH_WINDOW, Math.max(MIN_SMOOTH_WINDOW, rounded));
}

/**
 * Generates a normalized, symmetric zero-phase 1D Gaussian kernel for window sizes 1..15.
 * For winSize === 1, returns [1] (identity).
 */
export function gaussianKernel(winSize: number): number[] {
  const clamped = clampSmoothWindow(winSize);
  if (clamped <= 1) return [1];

  const radius = Math.floor(clamped / 2);
  const sigma = Math.max(0.5, clamped / 3.5);
  const twoSigmaSq = 2 * sigma * sigma;
  const weights: number[] = [];
  let sum = 0;

  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) / twoSigmaSq);
    weights.push(w);
    sum += w;
  }

  return weights.map((w) => w / sum);
}

/**
 * Smooths a numeric series with a symmetric Gaussian kernel using clamped boundary padding.
 */
export function smoothSeries(values: readonly number[], winSize: number): number[] {
  const n = values.length;
  if (n === 0) return [];
  const kernel = gaussianKernel(winSize);
  if (kernel.length === 1) return [...values];

  const radius = (kernel.length - 1) >> 1;
  const out = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = Math.min(n - 1, Math.max(0, i + k));
      acc += (values[idx] ?? 0) * (kernel[k + radius] ?? 0);
    }
    out[i] = acc;
  }

  return out;
}

export function smoothPoints(
  points: readonly (readonly [number, number])[],
  winSize: number,
): [number, number][] {
  if (points.length === 0) return [];
  const xs = smoothSeries(
    points.map((p) => p[0]),
    winSize,
  );
  const ys = smoothSeries(
    points.map((p) => p[1]),
    winSize,
  );
  return xs.map((x, i) => [x, ys[i] ?? 0]);
}

/**
 * Smooths contiguous valid (`ok: true`) runs in TrackFrameData (point, quad, similarity).
 */
export function smoothTrackFrames(
  frames: readonly TrackFrameData[],
  winSize: number,
): TrackFrameData[] {
  const clamped = clampSmoothWindow(winSize);
  if (frames.length === 0 || clamped <= 1) {
    return frames.map((f) => ({ ...f }));
  }

  const out: TrackFrameData[] = frames.map((f) => ({ ...f }));

  let runStart = 0;
  while (runStart < frames.length) {
    if (!frames[runStart]?.ok) {
      runStart += 1;
      continue;
    }
    let runEnd = runStart + 1;
    while (runEnd < frames.length && frames[runEnd]?.ok) {
      runEnd += 1;
    }

    const slice = frames.slice(runStart, runEnd);

    // Smooth points if all frames in the run carry point
    if (slice.every((f) => f.point !== undefined)) {
      const smoothed = smoothPoints(
        slice.map((f) => f.point!),
        clamped,
      );
      for (let i = 0; i < slice.length; i++) {
        out[runStart + i] = { ...out[runStart + i]!, point: smoothed[i]! };
      }
    }

    // Smooth 4-corner quads if all frames in the run carry 4-point quads
    if (slice.every((f) => f.quad !== undefined && f.quad.length === 4)) {
      const cornerSeries = [0, 1, 2, 3].map((cIdx) =>
        smoothPoints(
          slice.map((f) => f.quad![cIdx]!),
          clamped,
        ),
      );
      for (let i = 0; i < slice.length; i++) {
        const quad: [number, number][] = [
          cornerSeries[0]![i]!,
          cornerSeries[1]![i]!,
          cornerSeries[2]![i]!,
          cornerSeries[3]![i]!,
        ];
        out[runStart + i] = { ...out[runStart + i]!, quad };
      }
    }

    // Smooth similarity transforms if all frames in the run carry similarity
    if (slice.every((f) => f.similarity !== undefined)) {
      const txs = smoothSeries(
        slice.map((f) => f.similarity!.tx),
        clamped,
      );
      const tys = smoothSeries(
        slice.map((f) => f.similarity!.ty),
        clamped,
      );
      const rots = smoothSeries(
        slice.map((f) => f.similarity!.rot),
        clamped,
      );
      const logScales = smoothSeries(
        slice.map((f) => Math.log(Math.max(1e-6, f.similarity!.scale))),
        clamped,
      );
      for (let i = 0; i < slice.length; i++) {
        out[runStart + i] = {
          ...out[runStart + i]!,
          similarity: {
            tx: txs[i]!,
            ty: tys[i]!,
            rot: rots[i]!,
            scale: Math.exp(logScales[i]!),
          },
        };
      }
    }

    runStart = runEnd;
  }

  return out;
}

/**
 * Applies a manual point correction at `frameIndex` and blends the delta smoothly to neighbours within ±falloffFrames.
 */
export function applyManualCorrection(
  points: readonly (readonly [number, number])[],
  frameIndex: number,
  corrected: readonly [number, number],
  falloffFrames: number,
): [number, number][] {
  const out: [number, number][] = points.map((p) => [p[0], p[1]]);
  const target = out[frameIndex];
  if (!target) return out;

  const dx = corrected[0] - target[0];
  const dy = corrected[1] - target[1];
  const radius = Math.max(0, Math.round(falloffFrames));

  for (let i = Math.max(0, frameIndex - radius); i <= Math.min(out.length - 1, frameIndex + radius); i++) {
    const dist = Math.abs(i - frameIndex);
    const weight =
      radius === 0 ? (dist === 0 ? 1 : 0) : 0.5 * (1 + Math.cos((Math.PI * dist) / (radius + 1)));
    const cur = out[i]!;
    out[i] = [cur[0] + dx * weight, cur[1] + dy * weight];
  }

  return out;
}

/**
 * Trims trailing frames that are lost (`!ok`) or below `minConfidence`.
 */
export function trimBadTail<T extends { readonly ok: boolean; readonly confidence: number }>(
  frames: readonly T[],
  minConfidence = 0.5,
): T[] {
  let end = frames.length;
  while (end > 0) {
    const f = frames[end - 1]!;
    if (!f.ok || f.confidence < minConfidence) {
      end -= 1;
    } else {
      break;
    }
  }
  return frames.slice(0, end);
}
