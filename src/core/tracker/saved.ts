// spec: FEATURES §14.2, PLAN Phase 11
import { err, ok, type Result } from '../util/result';
import { type SimilarityTransform, type TrackFrameData } from './smoothing';

export type TrackMode = 'point' | 'planar' | 'stabilize';

export interface SavedTrackResult {
  readonly fps: number;
  readonly frames: readonly TrackFrameData[];
  readonly lostAtFrame?: number;
}

export interface SavedTrack {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly mode: TrackMode;
  readonly mediaPath: string;
  readonly srcRange: { readonly startSec: number; readonly endSec: number };
  readonly fps: number;
  readonly frameSize: { readonly w: number; readonly h: number };
  readonly result: SavedTrackResult;
  readonly createdAt: string;
  readonly thumbnailPath?: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPointTuple(v: unknown): v is [number, number] {
  return Array.isArray(v) && v.length === 2 && isFiniteNum(v[0]) && isFiniteNum(v[1]);
}

function validateSimilarity(v: unknown): Result<SimilarityTransform, string> {
  if (!isRecord(v)) return err('similarity must be an object');
  if (!isFiniteNum(v['tx']) || !isFiniteNum(v['ty']) || !isFiniteNum(v['rot']) || !isFiniteNum(v['scale'])) {
    return err('similarity fields tx, ty, rot, scale must be finite numbers');
  }
  if (v['scale'] <= 0) return err('similarity.scale must be positive');
  return ok({ tx: v['tx'], ty: v['ty'], rot: v['rot'], scale: v['scale'] });
}

function validateFrame(v: unknown, idx: number): Result<TrackFrameData, string> {
  if (!isRecord(v)) return err(`frames[${idx}] must be an object`);
  if (!isFiniteNum(v['frame']) || !Number.isInteger(v['frame'])) {
    return err(`frames[${idx}].frame must be an integer`);
  }
  if (!isFiniteNum(v['timeSec'])) return err(`frames[${idx}].timeSec must be a finite number`);
  if (typeof v['ok'] !== 'boolean') return err(`frames[${idx}].ok must be a boolean`);
  if (!isFiniteNum(v['confidence']) || v['confidence'] < 0 || v['confidence'] > 1) {
    return err(`frames[${idx}].confidence must be between 0 and 1`);
  }

  let point: [number, number] | undefined;
  if (v['point'] !== undefined) {
    if (!isPointTuple(v['point'])) return err(`frames[${idx}].point must be [x, y]`);
    point = [v['point'][0], v['point'][1]];
  }

  let quad: [number, number][] | undefined;
  if (v['quad'] !== undefined) {
    if (!Array.isArray(v['quad']) || v['quad'].length !== 4 || !v['quad'].every(isPointTuple)) {
      return err(`frames[${idx}].quad must be an array of 4 [x, y] points`);
    }
    quad = v['quad'].map((pt) => [pt[0], pt[1]]);
  }

  let similarity: SimilarityTransform | undefined;
  if (v['similarity'] !== undefined) {
    const simRes = validateSimilarity(v['similarity']);
    if (!simRes.ok) return err(`frames[${idx}].${simRes.error}`);
    similarity = simRes.value;
  }

  let homography: number[] | undefined;
  if (v['homography'] !== undefined) {
    if (!Array.isArray(v['homography']) || v['homography'].length !== 9 || !v['homography'].every(isFiniteNum)) {
      return err(`frames[${idx}].homography must be an array of 9 finite numbers`);
    }
    homography = [...v['homography']];
  }

  return ok({
    frame: v['frame'],
    timeSec: v['timeSec'],
    ok: v['ok'],
    confidence: v['confidence'],
    ...(point !== undefined ? { point } : {}),
    ...(quad !== undefined ? { quad } : {}),
    ...(similarity !== undefined ? { similarity } : {}),
    ...(homography !== undefined ? { homography } : {}),
  });
}

export function validateSavedTrack(raw: unknown): Result<SavedTrack, string> {
  if (!isRecord(raw)) return err('SavedTrack must be an object');
  if (raw['version'] !== 1) return err('SavedTrack.version must be 1');
  if (typeof raw['id'] !== 'string' || raw['id'].trim().length === 0) {
    return err('SavedTrack.id must be a non-empty string');
  }
  if (typeof raw['name'] !== 'string' || raw['name'].trim().length === 0) {
    return err('SavedTrack.name must be a non-empty string');
  }
  const mode = raw['mode'];
  if (mode !== 'point' && mode !== 'planar' && mode !== 'stabilize') {
    return err('SavedTrack.mode must be point, planar, or stabilize');
  }
  if (typeof raw['mediaPath'] !== 'string' || raw['mediaPath'].length === 0) {
    return err('SavedTrack.mediaPath must be a non-empty string');
  }

  const srcRange = raw['srcRange'];
  if (
    !isRecord(srcRange) ||
    !isFiniteNum(srcRange['startSec']) ||
    !isFiniteNum(srcRange['endSec']) ||
    srcRange['endSec'] < srcRange['startSec']
  ) {
    return err('SavedTrack.srcRange must have finite startSec <= endSec');
  }

  if (!isFiniteNum(raw['fps']) || raw['fps'] <= 0) {
    return err('SavedTrack.fps must be a positive number');
  }

  const frameSize = raw['frameSize'];
  if (
    !isRecord(frameSize) ||
    !isFiniteNum(frameSize['w']) ||
    !isFiniteNum(frameSize['h']) ||
    frameSize['w'] <= 0 ||
    frameSize['h'] <= 0
  ) {
    return err('SavedTrack.frameSize must have positive w and h');
  }

  const result = raw['result'];
  if (!isRecord(result)) return err('SavedTrack.result must be an object');
  if (!isFiniteNum(result['fps']) || result['fps'] <= 0) {
    return err('SavedTrack.result.fps must be a positive number');
  }
  if (!Array.isArray(result['frames'])) {
    return err('SavedTrack.result.frames must be an array');
  }

  const frames: TrackFrameData[] = [];
  for (let i = 0; i < result['frames'].length; i++) {
    const fRes = validateFrame(result['frames'][i], i);
    if (!fRes.ok) return fRes;
    frames.push(fRes.value);
  }

  let lostAtFrame: number | undefined;
  if (result['lostAtFrame'] !== undefined) {
    if (!isFiniteNum(result['lostAtFrame']) || !Number.isInteger(result['lostAtFrame'])) {
      return err('SavedTrack.result.lostAtFrame must be an integer');
    }
    lostAtFrame = result['lostAtFrame'];
  }

  if (typeof raw['createdAt'] !== 'string' || raw['createdAt'].length === 0) {
    return err('SavedTrack.createdAt must be a non-empty ISO string');
  }

  let thumbnailPath: string | undefined;
  if (raw['thumbnailPath'] !== undefined) {
    if (typeof raw['thumbnailPath'] !== 'string') {
      return err('SavedTrack.thumbnailPath must be a string');
    }
    thumbnailPath = raw['thumbnailPath'];
  }

  return ok({
    version: 1,
    id: raw['id'],
    name: raw['name'],
    mode,
    mediaPath: raw['mediaPath'],
    srcRange: { startSec: srcRange['startSec'], endSec: srcRange['endSec'] },
    fps: raw['fps'],
    frameSize: { w: frameSize['w'], h: frameSize['h'] },
    result: {
      fps: result['fps'],
      frames,
      ...(lostAtFrame !== undefined ? { lostAtFrame } : {}),
    },
    createdAt: raw['createdAt'],
    ...(thumbnailPath !== undefined ? { thumbnailPath } : {}),
  });
}

export function serializeSavedTrack(track: SavedTrack): string {
  return JSON.stringify(track, null, 2);
}

export function deserializeSavedTrack(json: string): Result<SavedTrack, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (e) {
    return err(`Invalid SavedTrack JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return validateSavedTrack(parsed);
}

/**
 * Checks whether a saved track's source time range overlaps a target clip's source range.
 */
export function verifySourceTimeMatch(
  saved: SavedTrack,
  clipSrcInSec: number,
  clipSrcOutSec: number,
  toleranceSec = 0.05,
): { readonly matches: boolean; readonly overlapSec: number; readonly offsetSec: number } {
  const overlapStart = Math.max(saved.srcRange.startSec, clipSrcInSec);
  const overlapEnd = Math.min(saved.srcRange.endSec, clipSrcOutSec);
  const overlapSec = Math.max(0, overlapEnd - overlapStart);
  const offsetSec = saved.srcRange.startSec - clipSrcInSec;
  const matches =
    overlapSec > 0 &&
    saved.srcRange.startSec >= clipSrcInSec - toleranceSec &&
    saved.srcRange.endSec <= clipSrcOutSec + toleranceSec;

  return { matches, overlapSec, offsetSec };
}
