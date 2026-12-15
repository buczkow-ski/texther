// spec: FEATURES §15, PLAN Phase 11
import { err, ok, type Result } from '../util/result';

export type ZoomSfxDirection = 'in' | 'out' | 'pan';

export interface SfxCandidate {
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly durationSec: number;
  readonly tags?: readonly string[];
  readonly direction?: ZoomSfxDirection;
  readonly peakOffsetSec?: number;
  /** Inherent pan bias of the SFX file (-1 = left, 0 = center, +1 = right). */
  readonly pan?: number;
}

export interface SfxPickRequest {
  readonly targetDurationSec: number;
  readonly direction: ZoomSfxDirection;
  /** Desired pan direction/offset (-1 = left, 0 = center, +1 = right). */
  readonly panOffset?: number;
  readonly excludeIds?: readonly string[];
  readonly preferShorterThanSec?: number;
}

export interface SfxPickResult {
  readonly candidate: SfxCandidate;
  readonly score: number;
  readonly inferredDirection: ZoomSfxDirection | 'neutral';
  /** Offset (seconds) from transition start where the SFX clip should begin so its peak aligns with transition midpoint. */
  readonly alignOffsetSec: number;
  /** Suggested stereo pan (-1..+1) to apply to the SFX clip. */
  readonly pan: number;
  /** Suggested trim duration in seconds. */
  readonly trimDurationSec: number;
}

const IN_KEYWORDS = /\b(in|zoom[-_ ]?in|push|riser|rise|suck|forward|enter)\b/i;
const OUT_KEYWORDS = /\b(out|zoom[-_ ]?out|pull|drop|back|exit|reverse)\b/i;
const PAN_KEYWORDS = /\b(pan|whip|swipe|swish|pass|left|right|lr|rl|slide)\b/i;
const LEFT_KEYWORDS = /\b(left|l2r|left[-_ ]?to[-_ ]?right)\b/i;
const RIGHT_KEYWORDS = /\b(right|r2l|right[-_ ]?to[-_ ]?left)\b/i;

export function inferSfxDirection(candidate: SfxCandidate): ZoomSfxDirection | 'neutral' {
  if (candidate.direction) return candidate.direction;
  const hay = [candidate.name, ...(candidate.tags ?? [])].join(' ');
  const isPan = PAN_KEYWORDS.test(hay);
  const isIn = IN_KEYWORDS.test(hay);
  const isOut = OUT_KEYWORDS.test(hay);

  if (isPan && !isIn && !isOut) return 'pan';
  if (isIn && !isOut) return 'in';
  if (isOut && !isIn) return 'out';
  if (isPan) return 'pan';
  return 'neutral';
}

export function inferSfxPan(candidate: SfxCandidate): number {
  if (candidate.pan !== undefined && Number.isFinite(candidate.pan)) {
    return Math.max(-1, Math.min(1, candidate.pan));
  }
  const hay = [candidate.name, ...(candidate.tags ?? [])].join(' ');
  const hasLeft = LEFT_KEYWORDS.test(hay);
  const hasRight = RIGHT_KEYWORDS.test(hay);
  if (hasLeft && !hasRight) return -0.7;
  if (hasRight && !hasLeft) return 0.7;
  return 0;
}

/**
 * Scores a single SFX candidate against a zoom/pan transition request.
 */
export function scoreSfxCandidate(candidate: SfxCandidate, req: SfxPickRequest): number {
  const inferred = inferSfxDirection(candidate);
  const targetDur = Math.max(0.05, req.targetDurationSec);
  const candDur = Math.max(0.01, candidate.durationSec);

  // 1. Direction score
  let dirScore = 0;
  if (inferred === req.direction) {
    dirScore = 4.0;
  } else if (inferred === 'neutral') {
    dirScore = 1.5;
  } else {
    dirScore = -2.5;
  }

  // 2. Duration fit score (peaks at candDur === targetDur, gently tolerates slightly longer clips)
  const relDiff = Math.abs(candDur - targetDur) / Math.max(0.15, targetDur);
  let durScore = 3.0 * Math.exp(-relDiff * 1.25);
  if (candDur < targetDur * 0.5) {
    durScore -= 1.0; // noticeably too short
  }
  if (req.preferShorterThanSec !== undefined && candDur > req.preferShorterThanSec) {
    durScore -= 1.0;
  }

  // 3. Pan alignment score
  let panScore = 0;
  const desiredPan = Math.max(-1, Math.min(1, req.panOffset ?? 0));
  const candPan = inferSfxPan(candidate);
  if (Math.abs(desiredPan) > 0.15) {
    if (Math.abs(candPan) > 0.15) {
      const sameSide = Math.sign(desiredPan) === Math.sign(candPan);
      panScore = sameSide ? 1.5 - Math.abs(desiredPan - candPan) * 0.5 : -1.0;
    } else {
      // Neutral stereo whoosh can be panned cleanly
      panScore = 0.25;
    }
  } else if (Math.abs(candPan) > 0.3) {
    // Request is centered, penalize hard-panned files slightly
    panScore = -0.5;
  }

  return dirScore + durScore + panScore;
}

/**
 * Picks the best matching user whoosh/SFX file for a zoom/pan transition.
 * Deterministic tie-breaking by candidate id.
 */
export function pickZoomSfx(
  candidates: readonly SfxCandidate[],
  req: SfxPickRequest,
): Result<SfxPickResult, string> {
  if (candidates.length === 0) {
    return err('No SFX candidates available');
  }
  if (!Number.isFinite(req.targetDurationSec) || req.targetDurationSec <= 0) {
    return err('targetDurationSec must be a positive number');
  }

  const excluded = new Set(req.excludeIds ?? []);
  const eligible = candidates.filter((c) => !excluded.has(c.id));
  const pool = eligible.length > 0 ? eligible : candidates;

  const scored = pool.map((candidate) => ({
    candidate,
    score: scoreSfxCandidate(candidate, req),
    inferredDirection: inferSfxDirection(candidate),
  }));

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return a.candidate.id.localeCompare(b.candidate.id);
  });

  const best = scored[0]!;
  const candDur = Math.max(0.01, best.candidate.durationSec);
  const peakSec =
    best.candidate.peakOffsetSec !== undefined && Number.isFinite(best.candidate.peakOffsetSec)
      ? Math.max(0, Math.min(candDur, best.candidate.peakOffsetSec))
      : candDur * 0.5;

  const transitionMid = req.targetDurationSec * 0.5;
  const alignOffsetSec = transitionMid - peakSec;
  const pan = Math.max(-1, Math.min(1, req.panOffset ?? inferSfxPan(best.candidate)));
  const trimDurationSec = Math.min(candDur, Math.max(req.targetDurationSec * 1.25, peakSec + transitionMid));

  return ok({
    candidate: best.candidate,
    score: best.score,
    inferredDirection: best.inferredDirection,
    alignOffsetSec,
    pan,
    trimDurationSec,
  });
}
