// spec: FEATURES §15, PLAN Phase 11
import { err, ok, type Result } from '../util/result';
import {
  normBoxToZoomTransform,
  type ZoomBox,
  type ZoomFrameSize,
  type ZoomTransform,
} from './box-math';

export type InfinityZoomDirection = 'in' | 'out';

export interface InfinityTransitionInput {
  readonly box: ZoomBox;
  readonly direction?: InfinityZoomDirection;
  readonly frame?: ZoomFrameSize;
  readonly transitionFrames?: number;
}

export interface InfinityKeySample {
  readonly u: number;
  readonly scaleFactor: number;
  readonly scalePct: number;
  readonly positionNorm: readonly [number, number];
  readonly rotationDeg: number;
}

export interface InfinityPairPlan {
  readonly direction: InfinityZoomDirection;
  readonly clipAStart: ZoomTransform;
  readonly clipAEnd: ZoomTransform;
  readonly clipBStart: ZoomTransform;
  readonly clipBEnd: ZoomTransform;
  readonly clipASamples: readonly InfinityKeySample[];
  readonly clipBSamples: readonly InfinityKeySample[];
}

export interface InfinityChainClipInput {
  readonly clipId: string;
  readonly portalBox?: ZoomBox;
}

export interface InfinityChainResult {
  readonly direction: InfinityZoomDirection;
  readonly pairs: readonly {
    readonly outgoingClipId: string;
    readonly incomingClipId: string;
    readonly plan: InfinityPairPlan;
  }[];
}

const IDENTITY_TRANSFORM: ZoomTransform = {
  scalePct: 100,
  scaleFactor: 1,
  positionNorm: [0.5, 0.5],
  rotationDeg: 0,
};

/**
 * Exponentially interpolates scale so apparent zoom speed d(ln s)/du is constant across [0, 1],
 * while keeping the portal focus point anchored smoothly along the zoom trajectory.
 */
function sampleExponentialTransition(
  from: ZoomTransform,
  to: ZoomTransform,
  steps: number,
): InfinityKeySample[] {
  const count = Math.max(2, Math.round(steps));
  const samples: InfinityKeySample[] = [];
  const ratio = to.scaleFactor / from.scaleFactor;
  const scaleSpan = to.scaleFactor - from.scaleFactor;

  for (let i = 0; i < count; i++) {
    const u = i / (count - 1);
    const scaleFactor = from.scaleFactor * Math.pow(ratio, u);
    // Perspective-consistent position blend: when scale changes exponentially,
    // interpolating position linearly in scaleFactor keeps the target point stationary on screen!
    const posT = Math.abs(scaleSpan) > 1e-12 ? (scaleFactor - from.scaleFactor) / scaleSpan : u;
    const posX = from.positionNorm[0] + (to.positionNorm[0] - from.positionNorm[0]) * posT;
    const posY = from.positionNorm[1] + (to.positionNorm[1] - from.positionNorm[1]) * posT;
    const rotationDeg = from.rotationDeg + (to.rotationDeg - from.rotationDeg) * u;

    samples.push({
      u,
      scaleFactor,
      scalePct: scaleFactor * 100,
      positionNorm: [posX, posY],
      rotationDeg,
    });
  }

  return samples;
}

/**
 * Computes Infinity Zoom continuity transforms for an outgoing clip A and incoming clip B.
 *
 * Continuity invariant (PLAN Phase 11 AC):
 *   last-frame scaleFactor of clip A === 1 / start-frame scaleFactor of clip B (within 1e-6).
 *
 * - For direction = 'in':
 *     Clip A zooms from 1.0 -> S = 1 / box.w (centering `box`).
 *     Clip B starts at 1 / S = box.w (matching the portal) -> 1.0 (full frame).
 * - For direction = 'out':
 *     Clip A zooms out from 1.0 -> box.w (shrinking into `box`).
 *     Clip B starts at 1 / box.w (surrounding `box`) -> 1.0 (full frame).
 */
export function computeInfinityPair(
  input: InfinityTransitionInput,
): Result<InfinityPairPlan, string> {
  const frame = input.frame ?? { w: 1920, h: 1080 };
  const direction = input.direction ?? 'in';
  const steps = Math.max(2, Math.round(input.transitionFrames ?? 12));

  const targetRes = normBoxToZoomTransform(input.box, frame);
  if (!targetRes.ok) return targetRes;
  const zoomedIn = targetRes.value;

  const boxCx = input.box.x + input.box.w / 2;
  const boxCy = input.box.y + input.box.h / 2;
  const boxRot = input.box.rotationDeg ?? 0;

  const invScaleFactor = 1 / zoomedIn.scaleFactor; // === input.box.w
  const portalPlaced: ZoomTransform = {
    scaleFactor: invScaleFactor,
    scalePct: invScaleFactor * 100,
    positionNorm: [boxCx, boxCy],
    rotationDeg: boxRot,
  };

  let clipAStart: ZoomTransform;
  let clipAEnd: ZoomTransform;
  let clipBStart: ZoomTransform;
  let clipBEnd: ZoomTransform;

  if (direction === 'in') {
    clipAStart = IDENTITY_TRANSFORM;
    clipAEnd = zoomedIn;
    // At cut: clipAEnd.scaleFactor = 1 / box.w; clipBStart.scaleFactor = box.w = 1 / clipAEnd.scaleFactor
    clipBStart = {
      scaleFactor: invScaleFactor,
      scalePct: invScaleFactor * 100,
      positionNorm: [0.5, 0.5],
      rotationDeg: 0,
    };
    clipBEnd = IDENTITY_TRANSFORM;
  } else {
    clipAStart = IDENTITY_TRANSFORM;
    clipAEnd = portalPlaced;
    // At cut: clipAEnd.scaleFactor = box.w; clipBStart.scaleFactor = 1 / box.w = 1 / clipAEnd.scaleFactor
    clipBStart = zoomedIn;
    clipBEnd = IDENTITY_TRANSFORM;
  }

  return ok({
    direction,
    clipAStart,
    clipAEnd,
    clipBStart,
    clipBEnd,
    clipASamples: sampleExponentialTransition(clipAStart, clipAEnd, steps),
    clipBSamples: sampleExponentialTransition(clipBStart, clipBEnd, steps),
  });
}

/**
 * Verifies the Infinity Zoom scale continuity invariant between two adjacent clips.
 */
export function verifyInfinityContinuity(
  clipAEndScaleFactor: number,
  clipBStartScaleFactor: number,
  tolerance = 1e-6,
): boolean {
  if (clipAEndScaleFactor <= 0 || clipBStartScaleFactor <= 0) return false;
  return Math.abs(clipAEndScaleFactor - 1 / clipBStartScaleFactor) <= tolerance;
}

/**
 * Computes Infinity Zoom transition plans across a chain of N >= 2 consecutive clips.
 */
export function computeInfinityChain(
  clips: readonly InfinityChainClipInput[],
  opts: {
    readonly direction?: InfinityZoomDirection;
    readonly frame?: ZoomFrameSize;
    readonly transitionFrames?: number;
  } = {},
): Result<InfinityChainResult, string> {
  if (clips.length < 2) {
    return err('Infinity Zoom chain requires at least 2 clips');
  }
  const direction = opts.direction ?? 'in';
  const pairs: {
    readonly outgoingClipId: string;
    readonly incomingClipId: string;
    readonly plan: InfinityPairPlan;
  }[] = [];

  for (let i = 0; i < clips.length - 1; i++) {
    const outClip = clips[i]!;
    const inClip = clips[i + 1]!;
    const box = outClip.portalBox;
    if (!box) {
      return err(`Clip "${outClip.clipId}" is missing a portalBox for transition to "${inClip.clipId}"`);
    }
    const pairRes = computeInfinityPair({
      box,
      direction,
      ...(opts.frame !== undefined ? { frame: opts.frame } : {}),
      ...(opts.transitionFrames !== undefined ? { transitionFrames: opts.transitionFrames } : {}),
    });
    if (!pairRes.ok) {
      return err(`Transition ${outClip.clipId} -> ${inClip.clipId}: ${pairRes.error}`);
    }
    pairs.push({
      outgoingClipId: outClip.clipId,
      incomingClipId: inClip.clipId,
      plan: pairRes.value,
    });
  }

  return ok({ direction, pairs });
}
