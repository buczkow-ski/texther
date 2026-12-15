// spec: FEATURES §10.1, PLAN Phase 9 (Paste Image track allocator property test & 6 aspect fit cases)
import { describe, expect, it } from 'vitest';
import { computeFitTransform } from '../../../src/core/paste/fit';
import { allocateVideoTrack, type AllocatableTrack } from '../../../src/core/paste/track-alloc';
import { TICKS_PER_SECOND } from '../../../src/core/time/ticks';
import { mulberry32 } from '../../../src/core/util/prng';

describe('FEATURES §10.1 — Paste Image track allocator', () => {
  it('never overlaps any clip on an unlocked track across 200 seeded random timelines', () => {
    const rng = mulberry32(998877);
    const sec = TICKS_PER_SECOND;

    for (let trial = 0; trial < 200; trial++) {
      const numTracks = rng.int(1, 6);
      const tracks: AllocatableTrack[] = [];
      for (let ti = 0; ti < numTracks; ti++) {
        const locked = rng.next() < 0.25;
        const clipCount = rng.int(0, 6);
        const clips = [];
        let cursor = 0n;
        for (let c = 0; c < clipCount; c++) {
          cursor += BigInt(rng.int(0, 4)) * sec;
          const dur = BigInt(rng.int(1, 5)) * sec;
          clips.push({ startTicks: cursor, endTicks: cursor + dur });
          cursor += dur;
        }
        tracks.push({ index: ti, locked, clips });
      }

      const start = BigInt(rng.int(0, 20)) * sec;
      const end = start + BigInt(rng.int(1, 6)) * sec;
      const alloc = allocateVideoTrack(tracks, start, end);

      if (alloc.needsNewTrack) {
        expect(alloc.trackIndex).toBe(numTracks);
        // Every existing unlocked track must indeed have an overlapping clip
        for (const tr of tracks) {
          if (tr.locked) continue;
          const hasOverlap = tr.clips.some((c) => BigInt(c.startTicks) < end && BigInt(c.endTicks) > start);
          expect(hasOverlap).toBe(true);
        }
      } else {
        const chosen = tracks.find((t) => t.index === alloc.trackIndex)!;
        expect(chosen.locked).toBe(false);
        for (const c of chosen.clips) {
          expect(BigInt(c.startTicks) >= end || BigInt(c.endTicks) <= start).toBe(true);
        }
        // Every lower unlocked track must have an overlap
        for (const tr of tracks) {
          if (tr.index >= alloc.trackIndex || tr.locked) continue;
          const hasOverlap = tr.clips.some((c) => BigInt(c.startTicks) < end && BigInt(c.endTicks) > start);
          expect(hasOverlap).toBe(true);
        }
      }
    }
  });

  it('adds a new track when all existing tracks are locked or occupied', () => {
    const tracks: AllocatableTrack[] = [
      { index: 0, locked: true, clips: [] },
      { index: 1, locked: false, clips: [{ startTicks: '0', endTicks: '500000000000' }] },
    ];
    expect(allocateVideoTrack(tracks, '100000000000', '200000000000')).toEqual({
      trackIndex: 2,
      needsNewTrack: true,
    });
  });
});

describe('FEATURES §10.1 — Paste Image None / Fit / Fill math (6 aspect cases)', () => {
  const cases: {
    name: string;
    img: { width: number; height: number };
    seq: { width: number; height: number };
    fitScale: number;
    fillScale: number;
  }[] = [
    { name: '16:9 HD image in 16:9 1080p', img: { width: 1280, height: 720 }, seq: { width: 1920, height: 1080 }, fitScale: 150, fillScale: 150 },
    { name: '9:16 portrait image in 16:9 landscape', img: { width: 1080, height: 1920 }, seq: { width: 1920, height: 1080 }, fitScale: 56.25, fillScale: 177.7778 },
    { name: '16:9 landscape image in 9:16 Reels', img: { width: 1920, height: 1080 }, seq: { width: 1080, height: 1920 }, fitScale: 56.25, fillScale: 177.7778 },
    { name: '1:1 square image in 16:9 landscape', img: { width: 1000, height: 1000 }, seq: { width: 1920, height: 1080 }, fitScale: 108, fillScale: 192 },
    { name: '1:1 square image in 9:16 vertical', img: { width: 1000, height: 1000 }, seq: { width: 1080, height: 1920 }, fitScale: 108, fillScale: 192 },
    { name: '21:9 ultrawide in 16:9 landscape', img: { width: 2560, height: 1080 }, seq: { width: 1920, height: 1080 }, fitScale: 75, fillScale: 100 },
  ];

  it.each(cases)('$name', ({ img, seq, fitScale, fillScale }) => {
    const none = computeFitTransform(img, seq, 'none');
    expect(none.scalePercent).toBe(100);
    expect(none.position).toEqual([0.5, 0.5]);

    const fit = computeFitTransform(img, seq, 'fit');
    expect(fit.scalePercent).toBeCloseTo(fitScale, 3);
    expect(fit.renderedWidth).toBeLessThanOrEqual(seq.width + 1e-6);
    expect(fit.renderedHeight).toBeLessThanOrEqual(seq.height + 1e-6);

    const fill = computeFitTransform(img, seq, 'fill');
    expect(fill.scalePercent).toBeCloseTo(fillScale, 3);
    expect(fill.renderedWidth).toBeGreaterThanOrEqual(seq.width - 1e-6);
    expect(fill.renderedHeight).toBeGreaterThanOrEqual(seq.height - 1e-6);
  });
});
