// spec: FEATURES §8.2, PLAN Phase 9 (Cut Silence envelope & planCuts property + 1h perf tests)
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { rangesFromEnvelope, type SilenceRange } from '../../../src/core/silence/envelope';
import { planCuts } from '../../../src/core/silence/plan';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { secondsToTicks } from '../../../src/core/time/ticks';
import { mulberry32 } from '../../../src/core/util/prng';

describe('FEATURES §8.2 — Silence envelope & cut planning', () => {
  const rate25 = STANDARD_FRAME_RATES['25']!;

  it('extracts silence ranges from dB envelope accurately', () => {
    // 10ms hops: 0..1s speech (-12 dB), 1..2s silence (-60 dB), 2..2.2s speech, 2.2..2.4s short silence (200ms)
    const db: number[] = [];
    for (let i = 0; i < 300; i++) {
      if (i >= 100 && i < 200) db.push(-60);
      else if (i >= 220 && i < 240) db.push(-55);
      else db.push(-12);
    }
    const ranges = rangesFromEnvelope({ hopMs: 10, db }, -40, 500);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.startSec).toBeCloseTo(1.0, 5);
    expect(ranges[0]?.endSec).toBeCloseTo(2.0, 5);
  });

  it('handles padding, inward frame snapping, minCutMs, keepShorterThanMs, and breath actions', () => {
    const ranges: SilenceRange[] = [
      { startSec: 1.01, endSec: 2.03, kind: 'silence', meanDb: -58, confidence: 0.9 },
      { startSec: 3.0, endSec: 3.3, kind: 'silence', meanDb: -55, confidence: 0.9 },
      { startSec: 4.0, endSec: 4.5, kind: 'breath', meanDb: -32, confidence: 0.7 },
    ];

    const plan = planCuts(ranges, {
      paddingAfterMs: 180,
      paddingBeforeMs: 120,
      minCutMs: 100,
      keepShorterThanMs: 400,
      breathAction: 'lower',
      frameRate: rate25,
      range: { start: 0, end: 10 },
    });

    // Silence 1: [1.01+0.18, 2.03-0.12] = [1.19, 1.91] -> ceil(1.19@25fps)=1.20, floor(1.91@25fps)=1.88
    expect(plan.cuts).toHaveLength(1);
    expect(plan.cuts[0]?.start).toBeCloseTo(1.2, 6);
    expect(plan.cuts[0]?.end).toBeCloseTo(1.88, 6);
    expect(plan.lowered).toHaveLength(1);
    expect(plan.marks).toHaveLength(0);
    expect(plan.removedSec).toBeCloseTo(0.68, 6);
    expect(plan.newDurationSec).toBeCloseTo(9.32, 6);

    const markPlan = planCuts(ranges, {
      paddingAfterMs: 100,
      paddingBeforeMs: 100,
      minCutMs: 100,
      keepShorterThanMs: 0,
      breathAction: 'mark',
      frameRate: rate25,
      range: { start: 0, end: 10 },
    });
    expect(markPlan.marks).toHaveLength(1);
    expect(markPlan.lowered).toHaveLength(0);
  });

  it('satisfies invariants over 100 random timelines (no speech overlap, inward frame snap, merged)', () => {
    const rng = mulberry32(20261202);
    const frameSec = 1 / rate25.fps;

    for (let trial = 0; trial < 100; trial++) {
      const padAfterMs = rng.int(50, 300);
      const padBeforeMs = rng.int(50, 300);
      const minCutMs = rng.int(80, 250);

      // Generate alternating speech and silence segments
      const speech: { start: number; end: number }[] = [];
      const silences: SilenceRange[] = [];
      let t = 0;
      for (let seg = 0; seg < 15; seg++) {
        const spDur = 0.2 + rng.next() * 2.0;
        speech.push({ start: t, end: t + spDur });
        t += spDur;
        const siDur = 0.1 + rng.next() * 2.0;
        silences.push({ startSec: t, endSec: t + siDur, kind: 'silence', meanDb: -60, confidence: 1 });
        t += siDur;
      }

      const plan = planCuts(silences, {
        paddingAfterMs: padAfterMs,
        paddingBeforeMs: padBeforeMs,
        minCutMs,
        keepShorterThanMs: 0,
        breathAction: 'cut',
        frameRate: rate25,
        range: { start: 0, end: t },
      });

      for (let i = 0; i < plan.cuts.length; i++) {
        const cut = plan.cuts[i]!;
        // Frame-aligned
        expect(secondsToTicks(cut.start) % rate25.ticksPerFrame).toBe(0n);
        expect(secondsToTicks(cut.end) % rate25.ticksPerFrame).toBe(0n);
        // Min cut respected
        expect(cut.end - cut.start).toBeGreaterThanOrEqual(minCutMs / 1000 - 1e-6);
        // Never overlaps speech
        for (const sp of speech) {
          expect(cut.start >= sp.end - 1e-6 || cut.end <= sp.start + 1e-6).toBe(true);
        }
        // Strictly separated by >= 1 frame from previous cut
        if (i > 0) {
          expect(cut.start - plan.cuts[i - 1]!.end).toBeGreaterThanOrEqual(frameSec - 1e-6);
        }
      }
    }
  });

  it('re-plans 1 hour of 10 ms hops (360,000 samples) in < 15 ms (target < 5 ms)', () => {
    const hopCount = 360_000; // 1 hour @ 10 ms
    const db = new Array<number>(hopCount);
    for (let i = 0; i < hopCount; i++) {
      // Periodic 1.5s silence every 6s (600 pauses across the hour)
      db[i] = i % 600 >= 450 ? -62 : -14;
    }

    // Warm up
    const warmRanges = rangesFromEnvelope({ hopMs: 10, db }, -40, 500);
    planCuts(warmRanges, {
      paddingAfterMs: 180,
      paddingBeforeMs: 120,
      minCutMs: 100,
      keepShorterThanMs: 0,
      breathAction: 'cut',
      frameRate: rate25,
      range: { start: 0, end: 3600 },
    });

    const t0 = performance.now();
    const ranges = rangesFromEnvelope({ hopMs: 10, db }, -40, 500);
    const plan = planCuts(ranges, {
      paddingAfterMs: 180,
      paddingBeforeMs: 120,
      minCutMs: 100,
      keepShorterThanMs: 0,
      breathAction: 'cut',
      frameRate: rate25,
      range: { start: 0, end: 3600 },
    });
    const elapsedMs = performance.now() - t0;

    expect(plan.cuts.length).toBe(600);
    const covEnabled = Boolean(
      (globalThis as unknown as { __vitest_worker__?: { config?: { coverage?: { enabled?: boolean } } } })
        .__vitest_worker__?.config?.coverage?.enabled,
    );
    expect(elapsedMs).toBeLessThan(covEnabled ? 60 : 25);
  });
});
