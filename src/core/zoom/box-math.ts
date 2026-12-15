// spec: FEATURES §15, PLAN Phase 11
import { err, ok, type Result } from '../util/result';

export interface ZoomBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rotationDeg?: number;
}

export interface ZoomFrameSize {
  readonly w: number;
  readonly h: number;
}

export interface ZoomTransform {
  readonly scalePct: number;
  readonly scaleFactor: number;
  readonly positionNorm: readonly [number, number];
  readonly rotationDeg: number;
}

export interface ClampBoxOptions {
  readonly minW?: number;
  readonly maxW?: number;
  readonly keepInFrame?: boolean;
  readonly preserveProportionalAspect?: boolean;
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * Clamps a normalized ZoomBox to valid dimensions and optionally keeps it inside [0..1, 0..1].
 * For proportional zoom boxes (same aspect ratio as the frame), normalized h === w.
 */
export function clampZoomBox(box: ZoomBox, opts: ClampBoxOptions = {}): ZoomBox {
  const minW = Math.max(1e-4, opts.minW ?? 0.05);
  const maxW = Math.max(minW, opts.maxW ?? 1.0);
  const preserveAspect = opts.preserveProportionalAspect ?? true;
  const keepInFrame = opts.keepInFrame ?? true;

  let w = Number.isFinite(box.w) ? box.w : 1;
  w = Math.min(maxW, Math.max(minW, w));

  const h = preserveAspect
    ? w
    : Math.min(maxW, Math.max(minW, Number.isFinite(box.h) ? box.h : w));

  let x = Number.isFinite(box.x) ? box.x : (1 - w) / 2;
  let y = Number.isFinite(box.y) ? box.y : (1 - h) / 2;

  if (keepInFrame) {
    if (w <= 1) {
      x = Math.min(1 - w, Math.max(0, x));
    }
    if (h <= 1) {
      y = Math.min(1 - h, Math.max(0, y));
    }
  }

  return {
    x,
    y,
    w,
    h,
    ...(box.rotationDeg !== undefined ? { rotationDeg: box.rotationDeg } : {}),
  };
}

/**
 * Builds a proportional normalized box centered at (cx, cy) with width `w`.
 */
export function buildProportionalBox(
  cx: number,
  cy: number,
  w: number,
  rotationDeg = 0,
  opts: ClampBoxOptions = {},
): ZoomBox {
  const raw: ZoomBox = {
    x: cx - w / 2,
    y: cy - w / 2,
    w,
    h: w,
    ...(rotationDeg !== 0 ? { rotationDeg } : {}),
  };
  return clampZoomBox(raw, { ...opts, preserveProportionalAspect: true });
}

/**
 * Converts a normalized zoom box { x, y, w, h, rotationDeg? } to Premiere Motion Transform
 * (scalePct, positionNorm, rotationDeg) such that the box center maps exactly to frame center (0.5, 0.5)
 * and scale = frameW / boxW (= 1 / box.w).
 */
export function normBoxToZoomTransform(
  box: ZoomBox,
  frame: ZoomFrameSize = { w: 1920, h: 1080 },
): Result<ZoomTransform, string> {
  if (!Number.isFinite(box.w) || box.w <= 0 || !Number.isFinite(box.h) || box.h <= 0) {
    return err('Zoom box width and height must be positive finite numbers');
  }
  if (frame.w <= 0 || frame.h <= 0) {
    return err('Frame dimensions must be positive');
  }

  const scaleFactor = 1 / box.w;
  const scalePct = scaleFactor * 100;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const boxRot = box.rotationDeg ?? 0;
  const rotationDeg = boxRot === 0 ? 0 : -boxRot;

  // Map box center in pixel space around anchor (0.5, 0.5):
  // P + R(rotationDeg) * scaleFactor * (C - Anchor) = FrameCenter
  // => P = FrameCenter - R(rotationDeg) * scaleFactor * (C - Anchor)
  const dxPx = (cx - 0.5) * frame.w * scaleFactor;
  const dyPx = (cy - 0.5) * frame.h * scaleFactor;

  const rad = rotationDeg * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rxPx = dxPx * cos - dyPx * sin;
  const ryPx = dxPx * sin + dyPx * cos;

  const posX = 0.5 - rxPx / frame.w;
  const posY = 0.5 - ryPx / frame.h;

  return ok({
    scalePct,
    scaleFactor,
    positionNorm: [posX, posY],
    rotationDeg,
  });
}

/**
 * Converts a pixel-space zoom box { x, y, w, h, rotationDeg? } to Premiere Motion Transform.
 */
export function pixelBoxToZoomTransform(
  boxPx: ZoomBox,
  frame: ZoomFrameSize,
): Result<ZoomTransform, string> {
  if (frame.w <= 0 || frame.h <= 0) {
    return err('Frame dimensions must be positive');
  }
  const normBox: ZoomBox = {
    x: boxPx.x / frame.w,
    y: boxPx.y / frame.h,
    w: boxPx.w / frame.w,
    h: boxPx.h / frame.h,
    ...(boxPx.rotationDeg !== undefined ? { rotationDeg: boxPx.rotationDeg } : {}),
  };
  return normBoxToZoomTransform(normBox, frame);
}

/**
 * Applies a ZoomTransform to a normalized frame point [nx, ny] and returns the resulting sequence-normalized point.
 */
export function applyZoomTransformToPoint(
  pointNorm: readonly [number, number],
  transform: ZoomTransform,
  frame: ZoomFrameSize = { w: 1920, h: 1080 },
): [number, number] {
  const dxPx = (pointNorm[0] - 0.5) * frame.w * transform.scaleFactor;
  const dyPx = (pointNorm[1] - 0.5) * frame.h * transform.scaleFactor;

  const rad = transform.rotationDeg * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rxPx = dxPx * cos - dyPx * sin;
  const ryPx = dxPx * sin + dyPx * cos;

  return [
    transform.positionNorm[0] + rxPx / frame.w,
    transform.positionNorm[1] + ryPx / frame.h,
  ];
}

/**
 * Inverse of normBoxToZoomTransform: recovers the proportional normalized ZoomBox from a ZoomTransform.
 */
export function zoomTransformToNormBox(
  transform: ZoomTransform,
  frame: ZoomFrameSize = { w: 1920, h: 1080 },
): Result<ZoomBox, string> {
  if (!Number.isFinite(transform.scaleFactor) || transform.scaleFactor <= 0) {
    return err('Transform scaleFactor must be positive');
  }
  if (frame.w <= 0 || frame.h <= 0) {
    return err('Frame dimensions must be positive');
  }

  const w = 1 / transform.scaleFactor;
  const rxPx = (0.5 - transform.positionNorm[0]) * frame.w;
  const ryPx = (0.5 - transform.positionNorm[1]) * frame.h;

  const rad = -transform.rotationDeg * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const dxPx = (rxPx * cos - ryPx * sin) / transform.scaleFactor;
  const dyPx = (rxPx * sin + ryPx * cos) / transform.scaleFactor;

  const cx = 0.5 + dxPx / frame.w;
  const cy = 0.5 + dyPx / frame.h;
  const boxRot = transform.rotationDeg === 0 ? 0 : -transform.rotationDeg;

  return ok({
    x: cx - w / 2,
    y: cy - w / 2,
    w,
    h: w,
    ...(boxRot !== 0 ? { rotationDeg: boxRot } : {}),
  });
}
