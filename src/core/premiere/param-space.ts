// spec: ARCHITECTURE §3.4, FEATURES §14-§18
export interface Point2D {
  x: number;
  y: number;
}

export interface FrameSize {
  width: number;
  height: number;
}

/** Converts pixel coordinates (0..width, 0..height) to Premiere normalized Motion coordinates [0..1]. */
export function pixelToNorm(pt: Point2D, frame: FrameSize): [number, number] {
  if (frame.width <= 0 || frame.height <= 0) {
    throw new RangeError('Frame dimensions must be positive');
  }
  return [pt.x / frame.width, pt.y / frame.height];
}

/** Converts Premiere normalized Motion coordinates [0..1] to pixel coordinates. */
export function normToPixel(norm: readonly [number, number], frame: FrameSize): Point2D {
  return {
    x: norm[0] * frame.width,
    y: norm[1] * frame.height,
  };
}

/** Converts a normalized target box {x,y,w,h} to Premiere Scale (%) and Position [nx,ny]. */
export function normBoxToTransform(box: { x: number; y: number; w: number; h: number }): {
  scalePct: number;
  positionNorm: [number, number];
} {
  if (box.w <= 0 || box.h <= 0) {
    throw new RangeError('Box width and height must be positive');
  }
  const scaleFactor = 1 / box.w;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  // Center of the box maps to frame center (0.5, 0.5):
  // pos + (cx - 0.5) * scaleFactor = 0.5 => pos = 0.5 - (cx - 0.5) * scaleFactor
  const posX = 0.5 - (cx - 0.5) * scaleFactor;
  const posY = 0.5 - (cy - 0.5) * scaleFactor;
  return {
    scalePct: scaleFactor * 100,
    positionNorm: [posX, posY],
  };
}
