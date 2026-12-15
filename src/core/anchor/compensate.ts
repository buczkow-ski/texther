// spec: FEATURES §17.1-§17.2, PLAN Phase 11
import { err, ok, type Result } from '../util/result';

export type AnchorPreset9 =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'center'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export interface AnchorFrameSize {
  readonly w: number;
  readonly h: number;
  readonly pixelAspect?: number;
}

export interface ReferenceBoxNorm {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface StaticTransformState {
  readonly positionNorm: readonly [number, number];
  readonly anchorNorm: readonly [number, number];
  readonly scalePct: number;
  readonly scaleWidthPct?: number;
  readonly uniformScale?: boolean;
  readonly rotationDeg: number;
}

export interface AnchorKeyframe<T> {
  readonly timeSec: number;
  readonly value: T;
}

export interface KeyframedTransformState {
  readonly position?: readonly AnchorKeyframe<readonly [number, number]>[];
  readonly anchor?: readonly AnchorKeyframe<readonly [number, number]>[];
  readonly scale?: readonly AnchorKeyframe<number>[];
  readonly scaleWidth?: readonly AnchorKeyframe<number>[];
  readonly rotation?: readonly AnchorKeyframe<number>[];
  readonly fallback: StaticTransformState;
}

export interface CompensatedKeyframedResult {
  readonly isKeyframed: boolean;
  readonly staticPositionNorm?: readonly [number, number];
  readonly staticAnchorNorm?: readonly [number, number];
  readonly positionKeys: readonly AnchorKeyframe<readonly [number, number]>[];
  readonly anchorKeys: readonly AnchorKeyframe<readonly [number, number]>[];
}

export const ANCHOR_PRESET_COORDS: Readonly<Record<AnchorPreset9, readonly [number, number]>> = {
  'top-left': [0, 0],
  'top-center': [0.5, 0],
  'top-right': [1, 0],
  'middle-left': [0, 0.5],
  center: [0.5, 0.5],
  'middle-right': [1, 0.5],
  'bottom-left': [0, 1],
  'bottom-center': [0.5, 1],
  'bottom-right': [1, 1],
};

const DEG_TO_RAD = Math.PI / 180;

/**
 * Resolves a 9-point anchor preset within a normalized reference box (default full media bounds [0,0,1,1]).
 */
export function anchorPresetToNorm(
  preset: AnchorPreset9,
  refBox: ReferenceBoxNorm = { x: 0, y: 0, w: 1, h: 1 },
): [number, number] {
  const [u, v] = ANCHOR_PRESET_COORDS[preset];
  return [refBox.x + u * refBox.w, refBox.y + v * refBox.h];
}

/**
 * Converts a pixel alpha-bounds box into a normalized ReferenceBoxNorm for visible-content anchoring.
 */
export function alphaBoundsToRefBox(
  boundsPx: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  media: AnchorFrameSize,
): Result<ReferenceBoxNorm, string> {
  if (media.w <= 0 || media.h <= 0) {
    return err('Media dimensions must be positive');
  }
  if (boundsPx.w <= 0 || boundsPx.h <= 0) {
    return err('Alpha bounds must have positive width and height');
  }
  return ok({
    x: boundsPx.x / media.w,
    y: boundsPx.y / media.h,
    w: boundsPx.w / media.w,
    h: boundsPx.h / media.h,
  });
}

/**
 * Pixel-space anchor compensation (FEATURES §17.2):
 *   P' = P + R(theta) * S * (A' - A)
 * where S = diag(scaleW, scaleH) / 100, P in sequence pixels, A/A' in media pixels.
 * Returns the compensated Position in sequence-normalized coordinates.
 */
export function compensateAnchorPosition(
  state: StaticTransformState,
  newAnchorNorm: readonly [number, number],
  media: AnchorFrameSize,
  seq: AnchorFrameSize,
): Result<[number, number], string> {
  if (media.w <= 0 || media.h <= 0 || seq.w <= 0 || seq.h <= 0) {
    return err('Media and sequence dimensions must be positive');
  }
  const mediaPar = media.pixelAspect ?? 1;
  const seqPar = seq.pixelAspect ?? 1;
  if (mediaPar <= 0 || seqPar <= 0) {
    return err('Pixel aspect ratios must be positive');
  }

  const uniform = state.uniformScale ?? true;
  const sy = state.scalePct / 100;
  const sx = (uniform ? state.scalePct : (state.scaleWidthPct ?? state.scalePct)) / 100;

  // (A' - A) in square media pixels
  const dAx = (newAnchorNorm[0] - state.anchorNorm[0]) * media.w * mediaPar;
  const dAy = (newAnchorNorm[1] - state.anchorNorm[1]) * media.h;

  // S * (A' - A)
  const scaledX = dAx * sx;
  const scaledY = dAy * sy;

  // R(theta) * S * (A' - A)
  const rad = state.rotationDeg * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rotX = scaledX * cos - scaledY * sin;
  const rotY = scaledX * sin + scaledY * cos;

  // P' = P + rot
  const posPxX = state.positionNorm[0] * seq.w * seqPar + rotX;
  const posPxY = state.positionNorm[1] * seq.h + rotY;

  return ok([posPxX / (seq.w * seqPar), posPxY / seq.h]);
}

/**
 * Evaluates where a media pixel point (e.g. a clip corner) lands in sequence pixel space
 * under the given StaticTransformState.
 */
export function transformMediaPointToSeqPx(
  mediaPtPx: readonly [number, number],
  state: StaticTransformState,
  media: AnchorFrameSize,
  seq: AnchorFrameSize,
): [number, number] {
  const mediaPar = media.pixelAspect ?? 1;
  const seqPar = seq.pixelAspect ?? 1;
  const uniform = state.uniformScale ?? true;
  const sy = state.scalePct / 100;
  const sx = (uniform ? state.scalePct : (state.scaleWidthPct ?? state.scalePct)) / 100;

  const dx = (mediaPtPx[0] - state.anchorNorm[0] * media.w) * mediaPar * sx;
  const dy = (mediaPtPx[1] - state.anchorNorm[1] * media.h) * sy;

  const rad = state.rotationDeg * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;

  const px = (state.positionNorm[0] * seq.w * seqPar + rx) / seqPar;
  const py = state.positionNorm[1] * seq.h + ry;
  return [px, py];
}

/**
 * Returns the 4 transformed corners of the media rectangle in sequence pixel coordinates.
 */
export function transformMediaCornersToSeqPx(
  state: StaticTransformState,
  media: AnchorFrameSize,
  seq: AnchorFrameSize,
): [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]] {
  const corners: readonly (readonly [number, number])[] = [
    [0, 0],
    [media.w, 0],
    [media.w, media.h],
    [0, media.h],
  ];
  return [
    transformMediaPointToSeqPx(corners[0]!, state, media, seq),
    transformMediaPointToSeqPx(corners[1]!, state, media, seq),
    transformMediaPointToSeqPx(corners[2]!, state, media, seq),
    transformMediaPointToSeqPx(corners[3]!, state, media, seq),
  ];
}

function interpScalar(
  keys: readonly AnchorKeyframe<number>[] | undefined,
  t: number,
  fallback: number,
): number {
  if (!keys || keys.length === 0) return fallback;
  if (keys.length === 1 || t <= keys[0]!.timeSec) return keys[0]!.value;
  if (t >= keys[keys.length - 1]!.timeSec) return keys[keys.length - 1]!.value;

  for (let i = 0; i < keys.length - 1; i++) {
    const k0 = keys[i]!;
    const k1 = keys[i + 1]!;
    if (t >= k0.timeSec && t <= k1.timeSec) {
      const span = k1.timeSec - k0.timeSec;
      if (span <= 0) return k1.value;
      const u = (t - k0.timeSec) / span;
      return k0.value + (k1.value - k0.value) * u;
    }
  }
  return fallback;
}

function interpPoint(
  keys: readonly AnchorKeyframe<readonly [number, number]>[] | undefined,
  t: number,
  fallback: readonly [number, number],
): [number, number] {
  if (!keys || keys.length === 0) return [fallback[0], fallback[1]];
  if (keys.length === 1 || t <= keys[0]!.timeSec) {
    return [keys[0]!.value[0], keys[0]!.value[1]];
  }
  const last = keys[keys.length - 1]!;
  if (t >= last.timeSec) {
    return [last.value[0], last.value[1]];
  }

  for (let i = 0; i < keys.length - 1; i++) {
    const k0 = keys[i]!;
    const k1 = keys[i + 1]!;
    if (t >= k0.timeSec && t <= k1.timeSec) {
      const span = k1.timeSec - k0.timeSec;
      if (span <= 0) return [k1.value[0], k1.value[1]];
      const u = (t - k0.timeSec) / span;
      return [
        k0.value[0] + (k1.value[0] - k0.value[0]) * u,
        k0.value[1] + (k1.value[1] - k0.value[1]) * u,
      ];
    }
  }
  return [fallback[0], fallback[1]];
}

function dedupeSortedTimes(times: number[], eps = 1e-9): number[] {
  if (times.length === 0) return [];
  times.sort((a, b) => a - b);
  const out: number[] = [times[0]!];
  for (let i = 1; i < times.length; i++) {
    const cur = times[i]!;
    if (cur - out[out.length - 1]! > eps) {
      out.push(cur);
    }
  }
  return out;
}

/**
 * Computes compensated Position (and Anchor) across the union of key times when Position, Anchor,
 * Scale, or Rotation are keyframed (FEATURES §17.2).
 */
export function compensateKeyframedAnchor(
  state: KeyframedTransformState,
  newAnchorNorm: readonly [number, number],
  media: AnchorFrameSize,
  seq: AnchorFrameSize,
): Result<CompensatedKeyframedResult, string> {
  const posKeysIn = state.position ? [...state.position].sort((a, b) => a.timeSec - b.timeSec) : [];
  const ancKeysIn = state.anchor ? [...state.anchor].sort((a, b) => a.timeSec - b.timeSec) : [];
  const scaleKeysIn = state.scale ? [...state.scale].sort((a, b) => a.timeSec - b.timeSec) : [];
  const scaleWKeysIn = state.scaleWidth ? [...state.scaleWidth].sort((a, b) => a.timeSec - b.timeSec) : [];
  const rotKeysIn = state.rotation ? [...state.rotation].sort((a, b) => a.timeSec - b.timeSec) : [];

  const allTimes = dedupeSortedTimes([
    ...posKeysIn.map((k) => k.timeSec),
    ...ancKeysIn.map((k) => k.timeSec),
    ...scaleKeysIn.map((k) => k.timeSec),
    ...scaleWKeysIn.map((k) => k.timeSec),
    ...rotKeysIn.map((k) => k.timeSec),
  ]);

  if (allTimes.length === 0) {
    const comp = compensateAnchorPosition(state.fallback, newAnchorNorm, media, seq);
    if (!comp.ok) return comp;
    return ok({
      isKeyframed: false,
      staticPositionNorm: comp.value,
      staticAnchorNorm: [newAnchorNorm[0], newAnchorNorm[1]],
      positionKeys: [],
      anchorKeys: [],
    });
  }

  const positionKeys: AnchorKeyframe<readonly [number, number]>[] = [];
  const anchorKeys: AnchorKeyframe<readonly [number, number]>[] = [];

  for (const t of allTimes) {
    const pos = interpPoint(posKeysIn, t, state.fallback.positionNorm);
    const anc = interpPoint(ancKeysIn, t, state.fallback.anchorNorm);
    const sc = interpScalar(scaleKeysIn, t, state.fallback.scalePct);
    const scW = interpScalar(
      scaleWKeysIn,
      t,
      state.fallback.scaleWidthPct ?? state.fallback.scalePct,
    );
    const rot = interpScalar(rotKeysIn, t, state.fallback.rotationDeg);

    const frameState: StaticTransformState = {
      positionNorm: pos,
      anchorNorm: anc,
      scalePct: sc,
      scaleWidthPct: scW,
      uniformScale: state.fallback.uniformScale ?? true,
      rotationDeg: rot,
    };

    const comp = compensateAnchorPosition(frameState, newAnchorNorm, media, seq);
    if (!comp.ok) return comp;

    positionKeys.push({ timeSec: t, value: comp.value });
    anchorKeys.push({ timeSec: t, value: [newAnchorNorm[0], newAnchorNorm[1]] });
  }

  return ok({
    isKeyframed: true,
    positionKeys,
    anchorKeys,
  });
}
