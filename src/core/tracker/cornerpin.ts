// spec: FEATURES §14.2, PLAN Phase 11
import { err, ok, type Result } from '../util/result';
import {
  evaluateMotionAt,
  mediaToSequence,
  sequenceToMedia,
  type KeyframedMotion,
  type MediaSize,
  type MotionState,
} from './mapping';
import { type TrackFrameData } from './smoothing';

export type PointTuple = readonly [number, number];

/** 4 corners in Corner Pin order: Upper Left, Upper Right, Lower Left, Lower Right. */
export interface CornerPinQuad {
  readonly ul: readonly [number, number];
  readonly ur: readonly [number, number];
  readonly ll: readonly [number, number];
  readonly lr: readonly [number, number];
}

export interface CornerPinProjection {
  readonly sequenceNorm: CornerPinQuad;
  readonly targetNorm: CornerPinQuad;
  readonly targetPixel: CornerPinQuad;
}

export interface CornerPinFrameKey {
  readonly frame: number;
  readonly timeSec: number;
  readonly upperLeftPx: readonly [number, number];
  readonly upperRightPx: readonly [number, number];
  readonly lowerLeftPx: readonly [number, number];
  readonly lowerRightPx: readonly [number, number];
  readonly upperLeftNorm: readonly [number, number];
  readonly upperRightNorm: readonly [number, number];
  readonly lowerLeftNorm: readonly [number, number];
  readonly lowerRightNorm: readonly [number, number];
}

export function quadFromArray(pts: readonly PointTuple[]): Result<CornerPinQuad, string> {
  if (pts.length !== 4) {
    return err(`Expected 4 quad corners, got ${pts.length}`);
  }
  return ok({
    ul: [pts[0]![0], pts[0]![1]],
    ur: [pts[1]![0], pts[1]![1]],
    ll: [pts[2]![0], pts[2]![1]],
    lr: [pts[3]![0], pts[3]![1]],
  });
}

/**
 * Projects a 4-corner quad from source media normalized coordinates through source Motion
 * into sequence space, and then into target layer pixel & normalized space for Corner Pin.
 */
export function projectQuadToTargetLayer(
  sourceQuad: CornerPinQuad,
  sourceMedia: MediaSize,
  sourceMotion: MotionState,
  targetMedia: MediaSize,
  targetMotion: MotionState,
  seq: MediaSize,
): Result<CornerPinProjection, string> {
  if (sourceMedia.w <= 0 || sourceMedia.h <= 0 || targetMedia.w <= 0 || targetMedia.h <= 0 || seq.w <= 0 || seq.h <= 0) {
    return err('Source, target, and sequence dimensions must be positive');
  }

  const seqUl = mediaToSequence(sourceQuad.ul, sourceMedia, sourceMotion, seq);
  const seqUr = mediaToSequence(sourceQuad.ur, sourceMedia, sourceMotion, seq);
  const seqLl = mediaToSequence(sourceQuad.ll, sourceMedia, sourceMotion, seq);
  const seqLr = mediaToSequence(sourceQuad.lr, sourceMedia, sourceMotion, seq);

  const tUl = sequenceToMedia(seqUl, targetMedia, targetMotion, seq);
  if (!tUl.ok) return tUl;
  const tUr = sequenceToMedia(seqUr, targetMedia, targetMotion, seq);
  if (!tUr.ok) return tUr;
  const tLl = sequenceToMedia(seqLl, targetMedia, targetMotion, seq);
  if (!tLl.ok) return tLl;
  const tLr = sequenceToMedia(seqLr, targetMedia, targetMotion, seq);
  if (!tLr.ok) return tLr;

  const toPx = (n: readonly [number, number]): [number, number] => [
    n[0] * targetMedia.w,
    n[1] * targetMedia.h,
  ];

  return ok({
    sequenceNorm: { ul: seqUl, ur: seqUr, ll: seqLl, lr: seqLr },
    targetNorm: { ul: tUl.value, ur: tUr.value, ll: tLl.value, lr: tLr.value },
    targetPixel: {
      ul: toPx(tUl.value),
      ur: toPx(tUr.value),
      ll: toPx(tLl.value),
      lr: toPx(tLr.value),
    },
  });
}

/**
 * Maps an entire planar track's frames into Corner Pin keyframes in target layer pixel space.
 */
export function mapTrackToCornerPin(
  frames: readonly TrackFrameData[],
  sourceMedia: MediaSize,
  sourceMotion: MotionState | KeyframedMotion,
  targetMedia: MediaSize,
  targetMotion: MotionState | KeyframedMotion,
  seq: MediaSize,
): Result<CornerPinFrameKey[], string> {
  const keys: CornerPinFrameKey[] = [];

  for (const frame of frames) {
    if (!frame.ok || !frame.quad) continue;
    const quadRes = quadFromArray(frame.quad);
    if (!quadRes.ok) return err(`Frame ${frame.frame}: ${quadRes.error}`);

    const srcM = 'fallback' in sourceMotion ? evaluateMotionAt(sourceMotion, frame.timeSec) : sourceMotion;
    const tgtM = 'fallback' in targetMotion ? evaluateMotionAt(targetMotion, frame.timeSec) : targetMotion;

    const proj = projectQuadToTargetLayer(quadRes.value, sourceMedia, srcM, targetMedia, tgtM, seq);
    if (!proj.ok) return err(`Frame ${frame.frame}: ${proj.error}`);

    keys.push({
      frame: frame.frame,
      timeSec: frame.timeSec,
      upperLeftPx: proj.value.targetPixel.ul,
      upperRightPx: proj.value.targetPixel.ur,
      lowerLeftPx: proj.value.targetPixel.ll,
      lowerRightPx: proj.value.targetPixel.lr,
      upperLeftNorm: proj.value.targetNorm.ul,
      upperRightNorm: proj.value.targetNorm.ur,
      lowerLeftNorm: proj.value.targetNorm.ll,
      lowerRightNorm: proj.value.targetNorm.lr,
    });
  }

  if (keys.length === 0) {
    return err('No valid planar track frames to project');
  }

  return ok(keys);
}
