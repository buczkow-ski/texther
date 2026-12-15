// spec: FEATURES §10.1 (Paste Image None / Fit / Fill scale math)

export type ImageFitMode = 'none' | 'fit' | 'fill';

export interface FrameDimensions {
  width: number;
  height: number;
}

export interface FitTransformResult {
  /** Uniform Motion.Scale percentage (100 = native pixels). */
  scalePercent: number;
  /** Resulting rendered width in sequence pixels. */
  renderedWidth: number;
  /** Resulting rendered height in sequence pixels. */
  renderedHeight: number;
  /** Normalized sequence centre position [0.5, 0.5]. */
  position: [number, number];
}

/**
 * Computes Motion.Scale (%) for placing an image into a sequence frame:
 * - `'none'`: 100% (1:1 pixels)
 * - `'fit'`: largest uniform scale so the entire image fits inside the frame (letterbox/pillarbox)
 * - `'fill'`: smallest uniform scale so the image covers the entire frame (no black bars)
 */
export function computeFitTransform(
  image: FrameDimensions,
  sequence: FrameDimensions,
  mode: ImageFitMode,
  pixelAspect = 1.0,
): FitTransformResult {
  if (
    !Number.isFinite(image.width) ||
    !Number.isFinite(image.height) ||
    image.width <= 0 ||
    image.height <= 0
  ) {
    throw new RangeError(`Invalid image dimensions: ${image.width}x${image.height}`);
  }
  if (
    !Number.isFinite(sequence.width) ||
    !Number.isFinite(sequence.height) ||
    sequence.width <= 0 ||
    sequence.height <= 0
  ) {
    throw new RangeError(`Invalid sequence dimensions: ${sequence.width}x${sequence.height}`);
  }

  const par = Number.isFinite(pixelAspect) && pixelAspect > 0 ? pixelAspect : 1.0;
  const effectiveSeqW = sequence.width * par;
  const scaleX = effectiveSeqW / image.width;
  const scaleY = sequence.height / image.height;

  let factor: number;
  switch (mode) {
    case 'none':
      factor = 1;
      break;
    case 'fit':
      factor = Math.min(scaleX, scaleY);
      break;
    case 'fill':
      factor = Math.max(scaleX, scaleY);
      break;
  }

  const scalePercent = factor * 100;
  return {
    scalePercent,
    renderedWidth: image.width * factor,
    renderedHeight: image.height * factor,
    position: [0.5, 0.5],
  };
}
