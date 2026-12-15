// spec: FEATURES §14.2, NATIVE_STACK §6.3, PLAN Phase 11
import { err, ok, type Result } from '../util/result';
import { type MediaSize } from './mapping';
import { clampSmoothWindow, smoothSeries, type TrackFrameData } from './smoothing';

export interface StabilizeOptions {
  readonly referenceFrameIndex?: number;
  readonly smoothWindow?: number;
  readonly maxZoomPct?: number;
  readonly stabilizePosition?: boolean;
  readonly stabilizeRotation?: boolean;
  readonly stabilizeScale?: boolean;
}

export interface StabilizeFrameKey {
  readonly frame: number;
  readonly timeSec: number;
  readonly position: readonly [number, number];
  readonly rotation: number;
  readonly scalePct: number;
  readonly rawScalePct: number;
}

export interface StabilizePlan {
  readonly referenceFrameIndex: number;
  readonly smoothWindow: number;
  readonly requiredZoomPct: number;
  readonly appliedZoomPct: number;
  readonly zoomClamped: boolean;
  readonly keys: readonly StabilizeFrameKey[];
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * Computes minimum uniform zoom factor (>= 1) needed so all 4 sequence frame corners stay covered
 * by the transformed source frame across every stabilized frame.
 */
export function computeAutoZoomFactor(
  transforms: readonly {
    readonly position: readonly [number, number];
    readonly rotation: number;
    readonly rawScalePct: number;
  }[],
  seq: MediaSize,
): number {
  const par = seq.pixelAspect ?? 1;
  const halfW = (seq.w * par) / 2;
  const halfH = seq.h / 2;
  if (halfW <= 0 || halfH <= 0) return 1;

  const corners: readonly (readonly [number, number])[] = [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
  ];

  let maxZoom = 1;

  for (const tf of transforms) {
    const s = Math.max(1e-6, tf.rawScalePct / 100);
    const shiftX = (tf.position[0] - 0.5) * seq.w * par;
    const shiftY = (tf.position[1] - 0.5) * seq.h;
    const rad = -tf.rotation * DEG_TO_RAD;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    for (const [cx, cy] of corners) {
      const dx = cx - shiftX;
      const dy = cy - shiftY;
      // Source-frame coordinates when extra zoom z = 1:
      const ux = (dx * cos - dy * sin) / s;
      const uy = (dx * sin + dy * cos) / s;

      const zx = Math.abs(ux) / halfW;
      const zy = Math.abs(uy) / halfH;
      if (zx > maxZoom) maxZoom = zx;
      if (zy > maxZoom) maxZoom = zy;
    }
  }

  return maxZoom;
}

/**
 * Computes inverse similarity stabilization keyframes relative to a reference frame,
 * applying Gaussian smoothing (window 1..15) and auto-zoom capped by maxZoomPct.
 * The reference frame is guaranteed to remain at exact identity (pos=[0.5,0.5], rot=0, rawScalePct=100).
 */
export function computeStabilizePlan(
  frames: readonly TrackFrameData[],
  seq: MediaSize,
  opts: StabilizeOptions = {},
): Result<StabilizePlan, string> {
  if (seq.w <= 0 || seq.h <= 0) {
    return err('Sequence dimensions must be positive');
  }
  const validFrames = frames.filter((f) => f.ok && f.similarity !== undefined);
  if (validFrames.length === 0) {
    return err('No valid tracked frames with similarity data');
  }

  const refIdx = Math.min(
    validFrames.length - 1,
    Math.max(0, Math.round(opts.referenceFrameIndex ?? 0)),
  );
  const smoothWin = clampSmoothWindow(opts.smoothWindow ?? 1);
  const maxZoomPct = Math.max(100, opts.maxZoomPct ?? 115);
  const stabPos = opts.stabilizePosition ?? true;
  const stabRot = opts.stabilizeRotation ?? true;
  const stabScale = opts.stabilizeScale ?? true;

  const rawTx = validFrames.map((f) => f.similarity!.tx);
  const rawTy = validFrames.map((f) => f.similarity!.ty);
  const rawRot = validFrames.map((f) => f.similarity!.rot);
  const rawLogScale = validFrames.map((f) => Math.log(Math.max(1e-6, f.similarity!.scale)));

  const sTx = smoothSeries(rawTx, smoothWin);
  const sTy = smoothSeries(rawTy, smoothWin);
  const sRot = smoothSeries(rawRot, smoothWin);
  const sLogScale = smoothSeries(rawLogScale, smoothWin);

  const refTx = sTx[refIdx]!;
  const refTy = sTy[refIdx]!;
  const refRot = sRot[refIdx]!;
  const refLogScale = sLogScale[refIdx]!;

  const par = seq.pixelAspect ?? 1;
  const sqW = seq.w * par;
  const sqH = seq.h;

  const rawTransforms = validFrames.map((f, i) => {
    const relTx = stabPos ? sTx[i]! - refTx : 0;
    const relTy = stabPos ? sTy[i]! - refTy : 0;
    const relRot = stabRot ? sRot[i]! - refRot : 0;
    const relScale = stabScale ? Math.exp(sLogScale[i]! - refLogScale) : 1;

    const invRot = -relRot;
    const invScale = 1 / relScale;

    // Invert camera motion p' = R(relRot)*relScale*p + [relTx, relTy] in square-pixel space:
    const rad = invRot * DEG_TO_RAD;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const txPx = relTx * sqW;
    const tyPx = relTy * sqH;
    const invTxPx = -(txPx * cos - tyPx * sin) * invScale;
    const invTyPx = -(txPx * sin + tyPx * cos) * invScale;

    return {
      frame: f.frame,
      timeSec: f.timeSec,
      position: [0.5 + invTxPx / sqW, 0.5 + invTyPx / sqH] as readonly [number, number],
      rotation: invRot,
      rawScalePct: invScale * 100,
    };
  });

  const requiredZoomFactor = computeAutoZoomFactor(rawTransforms, seq);
  const requiredZoomPct = requiredZoomFactor * 100;
  const appliedZoomPct = Math.min(requiredZoomPct, maxZoomPct);
  const appliedZoomFactor = appliedZoomPct / 100;
  const zoomClamped = requiredZoomPct > maxZoomPct + 1e-9;

  const keys: StabilizeFrameKey[] = rawTransforms.map((t) => ({
    frame: t.frame,
    timeSec: t.timeSec,
    position: t.position,
    rotation: t.rotation,
    rawScalePct: t.rawScalePct,
    scalePct: t.rawScalePct * appliedZoomFactor,
  }));

  return ok({
    referenceFrameIndex: refIdx,
    smoothWindow: smoothWin,
    requiredZoomPct,
    appliedZoomPct,
    zoomClamped,
    keys,
  });
}
