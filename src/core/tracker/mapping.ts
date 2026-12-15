// spec: FEATURES §14.3, PLAN Phase 11
import { err, ok, type Result } from '../util/result';

export interface MediaSize {
  readonly w: number;
  readonly h: number;
  readonly pixelAspect?: number;
}

export interface MotionState {
  readonly position: readonly [number, number];
  readonly scale: number;
  readonly scaleW?: number;
  readonly uniform: boolean;
  readonly rotation: number;
  readonly anchor: readonly [number, number];
}

export interface MotionKeyframe<T> {
  readonly timeSec: number;
  readonly value: T;
}

export interface KeyframedMotion {
  readonly position?: readonly MotionKeyframe<readonly [number, number]>[];
  readonly scale?: readonly MotionKeyframe<number>[];
  readonly scaleW?: readonly MotionKeyframe<number>[];
  readonly rotation?: readonly MotionKeyframe<number>[];
  readonly anchor?: readonly MotionKeyframe<readonly [number, number]>[];
  readonly fallback: MotionState;
}

const DEG_TO_RAD = Math.PI / 180;

export function evaluateScalarTrack(
  keys: readonly MotionKeyframe<number>[] | undefined,
  timeSec: number,
  fallback: number,
): number {
  if (!keys || keys.length === 0) return fallback;
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return fallback;
  if (keys.length === 1 || timeSec <= first.timeSec) return first.value;
  if (timeSec >= last.timeSec) return last.value;

  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const midKey = keys[mid]!;
    if (midKey.timeSec <= timeSec) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const k0 = keys[lo]!;
  const k1 = keys[hi]!;
  const span = k1.timeSec - k0.timeSec;
  if (span <= 0) return k1.value;
  const u = (timeSec - k0.timeSec) / span;
  return k0.value + (k1.value - k0.value) * u;
}

export function evaluatePointTrack(
  keys: readonly MotionKeyframe<readonly [number, number]>[] | undefined,
  timeSec: number,
  fallback: readonly [number, number],
): [number, number] {
  if (!keys || keys.length === 0) return [fallback[0], fallback[1]];
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return [fallback[0], fallback[1]];
  if (keys.length === 1 || timeSec <= first.timeSec) {
    return [first.value[0], first.value[1]];
  }
  if (timeSec >= last.timeSec) {
    return [last.value[0], last.value[1]];
  }

  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const midKey = keys[mid]!;
    if (midKey.timeSec <= timeSec) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const k0 = keys[lo]!;
  const k1 = keys[hi]!;
  const span = k1.timeSec - k0.timeSec;
  if (span <= 0) return [k1.value[0], k1.value[1]];
  const u = (timeSec - k0.timeSec) / span;
  return [
    k0.value[0] + (k1.value[0] - k0.value[0]) * u,
    k0.value[1] + (k1.value[1] - k0.value[1]) * u,
  ];
}

export function evaluateMotionAt(motion: KeyframedMotion, timeSec: number): MotionState {
  const fb = motion.fallback;
  const position = evaluatePointTrack(motion.position, timeSec, fb.position);
  const scale = evaluateScalarTrack(motion.scale, timeSec, fb.scale);
  const rotation = evaluateScalarTrack(motion.rotation, timeSec, fb.rotation);
  const anchor = evaluatePointTrack(motion.anchor, timeSec, fb.anchor);

  const out: MotionState = {
    position,
    scale,
    uniform: fb.uniform,
    rotation,
    anchor,
    ...(fb.scaleW !== undefined || motion.scaleW
      ? { scaleW: evaluateScalarTrack(motion.scaleW, timeSec, fb.scaleW ?? fb.scale) }
      : {}),
  };
  return out;
}

/**
 * Maps a normalized point in source media space [0..1, 0..1] to sequence-normalized space [0..1, 0..1].
 * Square-pixel formula: S = Pos + R(rot) * diag(scaleX, scaleY) * (P_media - Anchor).
 */
export function mediaToSequence(
  p: readonly [number, number],
  media: MediaSize,
  motion: MotionState,
  seq: MediaSize,
): [number, number] {
  if (media.w <= 0 || media.h <= 0 || seq.w <= 0 || seq.h <= 0) {
    throw new RangeError('Media and sequence dimensions must be positive');
  }
  const mediaPar = media.pixelAspect ?? 1;
  const seqPar = seq.pixelAspect ?? 1;
  if (mediaPar <= 0 || seqPar <= 0) {
    throw new RangeError('Pixel aspect ratios must be positive');
  }

  const px = p[0] * media.w * mediaPar;
  const py = p[1] * media.h;
  const ax = motion.anchor[0] * media.w * mediaPar;
  const ay = motion.anchor[1] * media.h;

  const sy = motion.scale / 100;
  const sx = (motion.uniform ? motion.scale : (motion.scaleW ?? motion.scale)) / 100;

  const ux = (px - ax) * sx;
  const uy = (py - ay) * sy;

  const rad = motion.rotation * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rx = ux * cos - uy * sin;
  const ry = ux * sin + uy * cos;

  const posX = motion.position[0] * seq.w * seqPar;
  const posY = motion.position[1] * seq.h;

  return [(posX + rx) / (seq.w * seqPar), (posY + ry) / seq.h];
}

/**
 * Exact inverse of mediaToSequence: maps a sequence-normalized point [sx, sy] back to media-normalized space.
 */
export function sequenceToMedia(
  s: readonly [number, number],
  media: MediaSize,
  motion: MotionState,
  seq: MediaSize,
): Result<[number, number], string> {
  if (media.w <= 0 || media.h <= 0 || seq.w <= 0 || seq.h <= 0) {
    return err('Media and sequence dimensions must be positive');
  }
  const mediaPar = media.pixelAspect ?? 1;
  const seqPar = seq.pixelAspect ?? 1;
  if (mediaPar <= 0 || seqPar <= 0) {
    return err('Pixel aspect ratios must be positive');
  }

  const sy = motion.scale / 100;
  const sx = (motion.uniform ? motion.scale : (motion.scaleW ?? motion.scale)) / 100;
  if (Math.abs(sx) < 1e-12 || Math.abs(sy) < 1e-12) {
    return err('Cannot invert Motion transform with zero scale');
  }

  const posX = motion.position[0] * seq.w * seqPar;
  const posY = motion.position[1] * seq.h;
  const rx = s[0] * seq.w * seqPar - posX;
  const ry = s[1] * seq.h - posY;

  const rad = -motion.rotation * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const ux = rx * cos - ry * sin;
  const uy = rx * sin + ry * cos;

  const dx = ux / sx;
  const dy = uy / sy;

  const ax = motion.anchor[0] * media.w * mediaPar;
  const ay = motion.anchor[1] * media.h;

  const px = ax + dx;
  const py = ay + dy;

  return ok([px / (media.w * mediaPar), py / media.h]);
}

export function mediaToSequenceAtTime(
  p: readonly [number, number],
  timeSec: number,
  media: MediaSize,
  motion: KeyframedMotion,
  seq: MediaSize,
): [number, number] {
  return mediaToSequence(p, media, evaluateMotionAt(motion, timeSec), seq);
}
