// spec: FEATURES §2.5, PLAN Phase 4
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../src/core/time/ticks';
import type { TranscriptJson, TranscriptWord } from '../../../src/core/transcript/schema';
import { segmentCaptions } from '../../../src/core/transcript/segment';
import { mulberry32 } from '../../../src/core/util/prng';

const FIXTURES = resolve(__dirname, '../../fixtures/transcripts');
const FPS25 = STANDARD_FRAME_RATES['25']!;
const FPS30 = STANDARD_FRAME_RATES['30']!;

function loadFixture(name: string): TranscriptJson {
  return JSON.parse(readFileSync(resolve(FIXTURES, name), 'utf8')) as TranscriptJson;
}

describe('FEATURES §2.5 segmentCaptions (5 split rules, CJK, Thai, cut-awareness, property tests)', () => {
  it('segments en-podcast fixture cleanly into balanced non-overlapping captions', () => {
    const tr = loadFixture('en-podcast.json');
    const caps = segmentCaptions(tr.words, { language: 'en', maxCharsPerLine: 42, maxLines: 2 }, [], FPS25);
    expect(caps.length).toBe(3);
    expect(caps[0]!.lines.join(' ')).toBe('Welcome back to the show, everyone.');
    expect(caps[1]!.lines.join(' ')).toBe('Today we are testing offline captions inside Premiere Pro!');
    expect(caps[2]!.lines.join(' ')).toBe('Everything runs 100% locally without any cloud uploads.');
    for (const c of caps) {
      expect(c.lines.length).toBeLessThanOrEqual(2);
      for (const l of c.lines) {
        expect(l.length).toBeLessThanOrEqual(42);
      }
    }
  });

  it('segments zh-short (CJK) without inserting spaces and wraps by characters', () => {
    const tr = loadFixture('zh-short.json');
    const caps = segmentCaptions(
      tr.words,
      { language: 'zh', maxCharsPerLine: 10, maxLines: 2, cutAware: false },
      [],
      FPS25,
    );
    expect(caps.length).toBeGreaterThanOrEqual(2);
    for (const c of caps) {
      for (const l of c.lines) {
        expect(l).not.toContain(' ');
        expect(Array.from(l).length).toBeLessThanOrEqual(10);
      }
    }
    expect(caps.map((c) => c.lines.join('')).join('')).toBe(
      '今天我们在剪辑软件中测试离线字幕功能。速度非常快！',
    );
  });

  it('segments th-short (Thai) on whisper token boundaries with no spaces', () => {
    const tr = loadFixture('th-short.json');
    const caps = segmentCaptions(
      tr.words,
      { language: 'th', maxCharsPerLine: 20, maxLines: 2, cutAware: false },
      [],
      FPS25,
    );
    expect(caps.length).toBeGreaterThanOrEqual(1);
    for (const c of caps) {
      for (const l of c.lines) {
        expect(l).not.toContain(' ');
      }
    }
    expect(caps.map((c) => c.lines.join('')).join('')).toBe(
      'สวัสดีครับวันนี้เรามาทดสอบคำบรรยายภาษาไทยแบบออฟไลน์',
    );
  });

  it('splits at video cuts (between words and inside words with >=50% after cut)', () => {
    const tr = loadFixture('cuts.json');
    // Cut at 2.0s lies between word[3] (1.64-1.96) and word[4] (2.04-2.48)
    // Cut at 4.4s lies inside word[8] "bridging" (4.20-4.80): 0.40s / 0.60s = 66% after cut -> splits before word[8]
    const cuts = [2.0, 4.4];
    const caps = segmentCaptions(
      tr.words,
      { language: 'en', maxCharsPerLine: 42, maxLines: 2, cutAware: true },
      cuts,
      FPS25,
    );

    expect(caps.length).toBeGreaterThanOrEqual(3);
    expect(caps[0]!.lastWord).toBe(3);
    expect(caps[1]!.firstWord).toBe(4);
    expect(caps[1]!.lastWord).toBe(7);
    expect(caps[2]!.firstWord).toBe(8);
    // Caption 0 must not extend past the 2.0s cut
    expect(caps[0]!.end).toBeLessThanOrEqual(2.0);
  });

  it('honours maxWordsPerCaption, maxDurationSec, and gapSplitMs', () => {
    const words: TranscriptWord[] = [
      { i: 0, text: 'One', start: 0, end: 0.4, p: 1, seg: 0 },
      { i: 1, text: 'two', start: 0.45, end: 0.9, p: 1, seg: 0 },
      { i: 2, text: 'three', start: 2.0, end: 2.5, p: 1, seg: 0 }, // 1.1s gap -> split
      { i: 3, text: 'four', start: 2.6, end: 3.0, p: 1, seg: 0 },
    ];
    const caps = segmentCaptions(
      words,
      { maxWordsPerCaption: 2, gapSplitMs: 700, minDurationSec: 0.8, cutAware: false },
      [],
      FPS30,
    );
    expect(caps).toHaveLength(2);
    expect(caps[0]!.firstWord).toBe(0);
    expect(caps[0]!.lastWord).toBe(1);
    expect(caps[1]!.firstWord).toBe(2);
    expect(caps[1]!.lastWord).toBe(3);
  });

  it('property test: never overlaps, always frame-snapped, honours minDuration unless next starts sooner', () => {
    const rng = mulberry32(2026);
    const sampleVocab = ['hello', 'world', 'caption', 'premiere', 'timeline', 'a', 'w', 'video', 'test.', 'ok'];
    const minDurationSec = 0.8;

    for (let trial = 0; trial < 100; trial++) {
      const count = rng.int(5, 35);
      const words: TranscriptWord[] = [];
      let t = rng.next() * 2;
      for (let i = 0; i < count; i++) {
        const dur = 0.1 + rng.next() * 0.45;
        const start = Math.round(t * 1000) / 1000;
        const end = Math.round((t + dur) * 1000) / 1000;
        words.push({ i, text: rng.pick(sampleVocab), start, end, p: 0.95, seg: 0 });
        t = end + (rng.next() < 0.2 ? 0.8 + rng.next() : rng.next() * 0.15);
      }

      const caps = segmentCaptions(
        words,
        { maxCharsPerLine: 28, maxLines: 2, minDurationSec, maxDurationSec: 4, cutAware: false },
        [],
        FPS25,
      );

      for (let i = 0; i < caps.length; i++) {
        const c = caps[i]!;
        expect(c.end).toBeGreaterThanOrEqual(c.start);
        // Frame snapped check
        expect(ticksToSeconds(secondsToTicks(c.start, FPS25, 'nearest'))).toBeCloseTo(c.start, 6);
        expect(ticksToSeconds(secondsToTicks(c.end, FPS25, 'nearest'))).toBeCloseTo(c.end, 6);

        if (i > 0) {
          expect(c.start).toBeGreaterThanOrEqual(caps[i - 1]!.end - 1e-9);
        }
        // minDuration honoured if plenty of room before next caption
        const next = caps[i + 1];
        if (!next || next.start - c.start >= minDurationSec + 1 / FPS25.fps) {
          expect(c.end - c.start).toBeGreaterThanOrEqual(minDurationSec - 1 / FPS25.fps - 1e-6);
        }
      }
    }
  });
});
