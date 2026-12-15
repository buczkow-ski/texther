// spec: FEATURES §16.2-§16.3, PLAN Phase 11
import { type FrameRate } from '../time/framerate';
import { formatTicks, secondsToTicks, ticksToSeconds } from '../time/ticks';
import { type CubicBezierTuple, type SpeedProfile, type SpeedSegment } from './presets';

export interface RampClipInput {
  readonly startSec: number;
  readonly endSec: number;
  readonly srcInSec: number;
  readonly isNest?: boolean;
}

export interface ComputedTimeRemapKey {
  readonly ticks: string;
  readonly timeSec: number;
  readonly sourceSec: number;
  readonly speed: number;
}

export interface RampComputeResult {
  readonly keys: readonly ComputedTimeRemapKey[];
  readonly sourceConsumedSec: number;
  readonly timelineDurationSec: number;
  readonly clampedToMedia: boolean;
  readonly nestSafe: boolean;
  readonly warnings: readonly string[];
}

export interface AtCutRampResult {
  readonly outgoing: RampComputeResult;
  readonly incoming: RampComputeResult;
}

function cubicBezierComponent(t: number, p1: number, p2: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t;
}

function cubicBezierDerivative(t: number, p1: number, p2: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * p1 + 6 * mt * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

/**
 * Evaluates a cubic-bezier easing curve [x1, y1, x2, y2] at progress u in [0, 1].
 */
export function evaluateCubicBezierEase(u: number, curve: CubicBezierTuple): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const [x1, y1, x2, y2] = curve;
  if (x1 === y1 && x2 === y2) return u;

  // Newton-Raphson with bisection fallback
  let s = u;
  for (let iter = 0; iter < 8; iter++) {
    const errX = cubicBezierComponent(s, x1, x2) - u;
    if (Math.abs(errX) < 1e-7) return cubicBezierComponent(s, y1, y2);
    const dx = cubicBezierDerivative(s, x1, x2);
    if (Math.abs(dx) < 1e-7) break;
    const next = s - errX / dx;
    if (next < 0 || next > 1) break;
    s = next;
  }

  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 32; iter++) {
    const mid = 0.5 * (lo + hi);
    const val = cubicBezierComponent(mid, x1, x2);
    if (Math.abs(val - u) < 1e-7) return cubicBezierComponent(mid, y1, y2);
    if (val < u) lo = mid;
    else hi = mid;
  }
  return cubicBezierComponent(0.5 * (lo + hi), y1, y2);
}

/**
 * Evaluates instantaneous playback speed (%) at timeline time `tSec` under `profile`.
 */
export function evaluateSpeedAt(profile: SpeedProfile, tSec: number): number {
  for (const seg of profile.segments) {
    if (tSec >= seg.startSec - 1e-12 && tSec <= seg.endSec + 1e-12) {
      const span = seg.endSec - seg.startSec;
      if (span <= 0 || seg.kind === 'hold') {
        return seg.startSpeedPct;
      }
      const u = Math.min(1, Math.max(0, (tSec - seg.startSec) / span));
      const eased = evaluateCubicBezierEase(u, profile.curve);
      return seg.startSpeedPct + (seg.endSpeedPct - seg.startSpeedPct) * eased;
    }
  }
  return 100;
}

/**
 * Numerically integrates source seconds consumed over [aSec, bSec] using composite Simpson's rule.
 */
export function integrateSourceConsumption(
  profile: SpeedProfile,
  aSec: number,
  bSec: number,
  subdivisions = 64,
): number {
  if (bSec <= aSec) return 0;
  // Break at every segment boundary inside (aSec, bSec) for exact piecewise integration
  const cuts: number[] = [aSec, bSec];
  for (const seg of profile.segments) {
    if (seg.startSec > aSec + 1e-12 && seg.startSec < bSec - 1e-12) cuts.push(seg.startSec);
    if (seg.endSec > aSec + 1e-12 && seg.endSec < bSec - 1e-12) cuts.push(seg.endSec);
  }
  cuts.sort((x, y) => x - y);

  let total = 0;
  const n = Math.max(4, subdivisions % 2 === 0 ? subdivisions : subdivisions + 1);

  for (let i = 0; i < cuts.length - 1; i++) {
    const t0 = cuts[i]!;
    const t1 = cuts[i + 1]!;
    const h = (t1 - t0) / n;
    if (h <= 1e-12) continue;

    // Sample slightly inward at endpoints to respect piecewise discontinuities cleanly
    const eps = Math.min(1e-9, h * 0.01);
    let sum = evaluateSpeedAt(profile, t0 + eps) + evaluateSpeedAt(profile, t1 - eps);
    for (let k = 1; k < n; k++) {
      const tk = t0 + k * h;
      sum += (k % 2 === 0 ? 2 : 4) * evaluateSpeedAt(profile, tk);
    }
    total += ((h / 3) * sum) / 100;
  }

  return total;
}

function scaleProfileSpeeds(profile: SpeedProfile, scale: number): SpeedProfile {
  return {
    ...profile,
    segments: profile.segments.map((seg) => ({
      ...seg,
      startSpeedPct: Math.max(1, seg.startSpeedPct * scale),
      endSpeedPct: Math.max(1, seg.endSpeedPct * scale),
    })),
  };
}

function clampProfileToWindow(profile: SpeedProfile, startSec: number, endSec: number): SpeedProfile {
  const clipped: SpeedSegment[] = [];
  for (const seg of profile.segments) {
    const s = Math.max(startSec, seg.startSec);
    const e = Math.min(endSec, seg.endSec);
    if (e <= s + 1e-9) continue;
    if (seg.kind === 'hold' || seg.endSec <= seg.startSec) {
      clipped.push({ ...seg, startSec: s, endSec: e });
    } else {
      const startSpeed = evaluateSpeedAt(profile, s);
      const endSpeed = evaluateSpeedAt(profile, e);
      clipped.push({
        startSec: s,
        endSec: e,
        startSpeedPct: startSpeed,
        endSpeedPct: endSpeed,
        kind: 'ramp',
      });
    }
  }
  return {
    ...profile,
    segments: clipped,
  };
}

/**
 * Converts a SpeedProfile on a clip into frame-snapped Premiere Time Remapping keys
 * (sampled every 2 frames over ramp intervals), preserving timeline duration and clamping
 * when available source media runs short.
 */
export function speedProfileToRemapKeys(
  profile: SpeedProfile,
  clip: RampClipInput,
  frameRate: FrameRate,
  sourceDurationSec: number,
  opts: { readonly sampleEveryFrames?: number } = {},
): RampComputeResult {
  const warnings: string[] = [];
  const sampleStepFrames = Math.max(1, Math.round(opts.sampleEveryFrames ?? 2));
  const frameDurSec = 1 / frameRate.fps;
  const clipStart = clip.startSec;
  const clipEnd = Math.max(clip.startSec, clip.endSec);
  const timelineDurationSec = clipEnd - clipStart;

  if (timelineDurationSec <= 1e-9) {
    const tTicks = secondsToTicks(clipStart, frameRate, 'nearest');
    return {
      keys: [{ ticks: formatTicks(tTicks), timeSec: clipStart, sourceSec: clip.srcInSec, speed: 100 }],
      sourceConsumedSec: 0,
      timelineDurationSec: 0,
      clampedToMedia: false,
      nestSafe: true,
      warnings: ['Clip has zero duration'],
    };
  }

  let effectiveProfile = clampProfileToWindow(profile, clipStart, clipEnd);
  const rawConsumed = integrateSourceConsumption(effectiveProfile, clipStart, clipEnd);
  const availableMediaSec = Math.max(0, sourceDurationSec - clip.srcInSec);
  let clampedToMedia = false;

  if (rawConsumed > availableMediaSec + 1e-6) {
    clampedToMedia = true;
    const ratio = availableMediaSec > 0 ? availableMediaSec / rawConsumed : 0.01;
    effectiveProfile = scaleProfileSpeeds(effectiveProfile, ratio);
    // Also check if baseline 100% outside segments still overflows available media
    const baseIntegralOutside =
      integrateSourceConsumption({ ...effectiveProfile, segments: [] }, clipStart, clipEnd) -
      effectiveProfile.segments.reduce((acc, seg) => acc + (seg.endSec - seg.startSec), 0);
    const rechecked = integrateSourceConsumption(effectiveProfile, clipStart, clipEnd);

    if (rechecked > availableMediaSec + 1e-6) {
      // Scale the entire clip uniformly by inserting full-clip coverage scaled to availableMediaSec
      const uniformFactor = availableMediaSec / Math.max(1e-9, rawConsumed);
      const fullSegments: SpeedSegment[] = [];
      let cursor = clipStart;
      const sortedSegs = [...clampProfileToWindow(profile, clipStart, clipEnd).segments].sort(
        (a, b) => a.startSec - b.startSec,
      );
      for (const seg of sortedSegs) {
        if (seg.startSec > cursor + 1e-9) {
          const sp = Math.max(1, 100 * uniformFactor);
          fullSegments.push({
            startSec: cursor,
            endSec: seg.startSec,
            startSpeedPct: sp,
            endSpeedPct: sp,
            kind: 'hold',
          });
        }
        fullSegments.push({
          startSec: seg.startSec,
          endSec: seg.endSec,
          startSpeedPct: Math.max(1, seg.startSpeedPct * uniformFactor),
          endSpeedPct: Math.max(1, seg.endSpeedPct * uniformFactor),
          kind: seg.kind,
        });
        cursor = Math.max(cursor, seg.endSec);
      }
      if (cursor < clipEnd - 1e-9) {
        const sp = Math.max(1, 100 * uniformFactor);
        fullSegments.push({
          startSec: cursor,
          endSec: clipEnd,
          startSpeedPct: sp,
          endSpeedPct: sp,
          kind: 'hold',
        });
      }
      effectiveProfile = { ...effectiveProfile, segments: fullSegments };
    }

    warnings.push(
      `Speed ramp required ${rawConsumed.toFixed(2)}s of media but only ${availableMediaSec.toFixed(2)}s is available${baseIntegralOutside > 0 ? '' : ''}; profile scaled down to fit.`,
    );
  }

  // Collect keyframe sample times snapped to frames
  const tickSet = new Set<bigint>();
  const addTime = (tSec: number): void => {
    const clampedT = Math.min(clipEnd, Math.max(clipStart, tSec));
    const ticks = secondsToTicks(clampedT, frameRate, 'nearest');
    const minTicks = secondsToTicks(clipStart, frameRate, 'nearest');
    const maxTicks = secondsToTicks(clipEnd, frameRate, 'nearest');
    const bounded = ticks < minTicks ? minTicks : ticks > maxTicks ? maxTicks : ticks;
    tickSet.add(bounded);
  };

  addTime(clipStart);
  addTime(clipEnd);

  for (const seg of effectiveProfile.segments) {
    addTime(seg.startSec);
    addTime(seg.endSec);
    if (seg.kind === 'ramp') {
      const stepSec = sampleStepFrames * frameDurSec;
      for (let t = seg.startSec + stepSec; t < seg.endSec - frameDurSec * 0.25; t += stepSec) {
        addTime(t);
      }
    }
  }

  const sortedTicks = [...tickSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const keys: ComputedTimeRemapKey[] = [];
  let accSourceSec = clip.srcInSec;
  let prevTimeSec = clipStart;

  for (let i = 0; i < sortedTicks.length; i++) {
    const ticks = sortedTicks[i]!;
    const timeSec = ticksToSeconds(ticks);
    if (i > 0 && timeSec > prevTimeSec) {
      accSourceSec += integrateSourceConsumption(effectiveProfile, prevTimeSec, timeSec, 16);
    }
    const clampedSourceSec = Math.min(sourceDurationSec, accSourceSec);
    const speed = evaluateSpeedAt(effectiveProfile, timeSec);
    keys.push({
      ticks: formatTicks(ticks),
      timeSec,
      sourceSec: clampedSourceSec,
      speed,
    });
    prevTimeSec = timeSec;
  }

  const finalSourceConsumed = Math.max(0, (keys[keys.length - 1]?.sourceSec ?? clip.srcInSec) - clip.srcInSec);

  return {
    keys,
    sourceConsumedSec: finalSourceConsumed,
    timelineDurationSec,
    clampedToMedia,
    nestSafe: true,
    warnings,
  };
}

/**
 * Splits a speed ramp profile across a cut point (FEATURES §16.2 "At cut"):
 * pre-anchor segments go to the outgoing clip, post-anchor segments go to the incoming clip.
 */
export function splitProfileAtCut(
  profile: SpeedProfile,
  cutSec: number,
  outgoingClip: RampClipInput,
  incomingClip: RampClipInput,
  frameRate: FrameRate,
  outgoingSourceDurationSec: number,
  incomingSourceDurationSec: number,
): AtCutRampResult {
  const preProfile = clampProfileToWindow(profile, outgoingClip.startSec, Math.min(outgoingClip.endSec, cutSec));
  const postProfile = clampProfileToWindow(profile, Math.max(incomingClip.startSec, cutSec), incomingClip.endSec);

  return {
    outgoing: speedProfileToRemapKeys(preProfile, outgoingClip, frameRate, outgoingSourceDurationSec),
    incoming: speedProfileToRemapKeys(postProfile, incomingClip, frameRate, incomingSourceDurationSec),
  };
}
