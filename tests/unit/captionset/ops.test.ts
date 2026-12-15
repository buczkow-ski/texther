// spec: FEATURES §2.9, MCP_INTEGRATION §6.1, §9
import { describe, expect, it } from 'vitest';
import { createCaptionSet, MAX_CAPTION_HISTORY } from '../../../src/core/captionset/model';
import {
  applyOps,
  getChangedSegmentsSince,
  type CaptionOp,
} from '../../../src/core/captionset/ops';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../src/core/time/ticks';
import { DEFAULT_CAPTION_FORMAT } from '../../../src/core/transcript/schema';
import { createIdFactory } from '../../../src/core/util/ids';
import { mulberry32 } from '../../../src/core/util/prng';

const FPS25 = STANDARD_FRAME_RATES['25']!;

function makeSampleSet() {
  return createCaptionSet({
    id: 'cset_1',
    name: 'Polskie napisy',
    projectKey: 'proj_1',
    sequenceId: 'seq_1',
    language: 'pl',
    target: 'mogrt',
    createdAt: '2026-12-02T10:00:00.000Z',
    segments: [
      {
        id: 'seg_1',
        start: 0.4,
        end: 2.0,
        text: 'Witaj w premiera pro',
        words: [
          { i: 0, text: 'Witaj', start: 0.4, end: 0.8, p: 0.99, seg: 0 },
          { i: 1, text: 'w', start: 0.82, end: 0.95, p: 0.99, seg: 0 },
          { i: 2, text: 'premiera', start: 0.96, end: 1.5, p: 0.95, seg: 0 },
          { i: 3, text: 'pro', start: 1.52, end: 2.0, p: 0.98, seg: 0 },
        ],
      },
      {
        id: 'seg_2',
        start: 2.4,
        end: 4.0,
        text: 'To jest drugi napis.',
      },
      {
        id: 'seg_3',
        start: 4.4,
        end: 6.0,
        text: 'A to trzeci.',
      },
    ],
  });
}

describe('MCP_INTEGRATION §6.1 CaptionSet applyOps (all 11 ops, atomicity, invariants)', () => {
  it('preserves exact word timings on case/punctuation-only set_text edits, redistributes otherwise', () => {
    const set = makeSampleSet();
    const res1 = applyOps(
      set,
      [{ op: 'set_text', segmentId: 'seg_1', text: 'WITAJ w premiera pro!' }],
      { frameRate: FPS25, sequenceDurationSec: 20 },
    );
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      const seg = res1.value.set.segments[0]!;
      expect(seg.words?.map((w) => [w.text, w.start, w.end])).toEqual([
        ['WITAJ', 0.4, 0.8],
        ['w', 0.82, 0.95],
        ['premiera', 0.96, 1.5],
        ['pro!', 1.52, 2.0],
      ]);
      expect(res1.value.set.revision).toBe(2);
      expect(res1.value.changed.has('seg_1')).toBe(true);
    }

    // Changing actual words redistributes timings proportionally
    const res2 = applyOps(
      set,
      [{ op: 'set_text', segmentId: 'seg_1', text: 'Nowy tekst' }],
      { frameRate: FPS25, sequenceDurationSec: 20 },
    );
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      const seg = res2.value.set.segments[0]!;
      expect(seg.words).toHaveLength(2);
      expect(seg.words![0]!.start).toBe(0.4);
      expect(seg.words![1]!.end).toBe(2.0);
    }
  });

  it('is atomic: if any op in a batch fails, original set is untouched and error is returned', () => {
    const set = makeSampleSet();
    const res = applyOps(
      set,
      [
        { op: 'set_text', segmentId: 'seg_1', text: 'Zmieniony' },
        { op: 'delete', segmentId: 'seg_nonexistent' },
      ],
      { frameRate: FPS25, sequenceDurationSec: 20 },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('NOT_FOUND');
      expect(res.error.opIndex).toBe(1);
    }
    expect(set.segments[0]!.text).toBe('Witaj w premiera pro');
    expect(set.revision).toBe(1);
  });

  it('handles set_timing, insert, delete, split, merge, replace, shift, set_speaker, set_style, reflow', () => {
    const idFactory = createIdFactory(7);
    let set = makeSampleSet();

    // set_timing + overlap auto-trim with warning
    const tRes = applyOps(
      set,
      [{ op: 'set_timing', segmentId: 'seg_1', start: 0.41, end: 2.6 }],
      { frameRate: FPS25, sequenceDurationSec: 20, idFactory },
    );
    expect(tRes.ok).toBe(true);
    if (!tRes.ok) return;
    expect(tRes.value.warnings.length).toBeGreaterThan(0);
    expect(tRes.value.set.segments[0]!.end).toBe(2.4); // trimmed to seg_2.start
    set = tRes.value.set;

    // strictTiming rejects overlap
    const strictFail = applyOps(
      set,
      [{ op: 'set_timing', segmentId: 'seg_1', end: 3.0 }],
      { frameRate: FPS25, sequenceDurationSec: 20, strictTiming: true },
    );
    expect(strictFail.ok).toBe(false);

    // insert, split, merge, replace, shift, set_speaker, set_style
    const batch: CaptionOp[] = [
      { op: 'insert', id: 'seg_ins', start: 6.4, end: 7.6, text: 'Czwarty wpis', afterSegmentId: 'seg_3' },
      { op: 'split', segmentId: 'seg_1', atWordIndex: 2 },
      { op: 'replace', find: 'premiera', replace: 'Premiere', wholeWord: true, caseSensitive: false },
      { op: 'set_speaker', segmentIds: ['seg_2', 'seg_3'], speaker: 'Host' },
      { op: 'set_style', segmentIds: ['seg_2'], style: { color: '#F59E0B', uppercase: true } },
      { op: 'shift', deltaSec: 0.2, fromSec: 4.0 },
    ];
    const bRes = applyOps(set, batch, { frameRate: FPS25, sequenceDurationSec: 20, idFactory });
    expect(bRes.ok).toBe(true);
    if (!bRes.ok) return;
    set = bRes.value.set;
    expect(set.segments.some((s) => s.text.includes('Premiere'))).toBe(true);
    expect(set.segments.find((s) => s.id === 'seg_2')?.speaker).toBe('Host');
    expect(set.segments.find((s) => s.id === 'seg_2')?.style?.color).toBe('#F59E0B');
    expect(set.segments.find((s) => s.id === 'seg_3')?.start).toBeCloseTo(4.6, 5);

    // merge adjacent segments
    const mergeRes = applyOps(
      set,
      [{ op: 'merge', segmentIds: ['seg_2', 'seg_3'] }],
      { frameRate: FPS25, sequenceDurationSec: 20, idFactory },
    );
    expect(mergeRes.ok).toBe(true);
    if (!mergeRes.ok) return;
    set = mergeRes.value.set;
    expect(set.segments.find((s) => s.id === 'seg_2')?.text).toContain('A to trzeci.');
    expect(set.segments.find((s) => s.id === 'seg_3')).toBeUndefined();

    // reflow
    const reflowRes = applyOps(
      set,
      [{ op: 'reflow', format: { ...DEFAULT_CAPTION_FORMAT, maxCharsPerLine: 18, maxLines: 1, language: 'pl' } }],
      { frameRate: FPS25, sequenceDurationSec: 20, idFactory },
    );
    expect(reflowRes.ok).toBe(true);
    if (reflowRes.ok) {
      expect(reflowRes.value.set.segments.length).toBeGreaterThanOrEqual(2);
      const changedSince1 = getChangedSegmentsSince(reflowRes.value.set, 1);
      expect(changedSince1.length).toBeGreaterThan(0);
    }
  });

  it('caps revision history at 50 entries and keeps invariants across randomized ops', () => {
    const rng = mulberry32(99);
    const idFactory = createIdFactory(123);
    let set = makeSampleSet();

    for (let i = 0; i < 65; i++) {
      const target = rng.pick(set.segments);
      const res = applyOps(
        set,
        [{ op: 'set_text', segmentId: target.id, text: `Tekst numer ${i}` }],
        { frameRate: FPS25, sequenceDurationSec: 30, idFactory },
      );
      expect(res.ok).toBe(true);
      if (res.ok) set = res.value.set;
    }

    expect(set.revision).toBe(66);
    expect(set.history).toHaveLength(MAX_CAPTION_HISTORY);
    expect(set.history[0]!.revision).toBe(17);
    expect(set.history[49]!.revision).toBe(66);

    // Every segment frame-snapped and non-overlapping
    for (let i = 0; i < set.segments.length; i++) {
      const s = set.segments[i]!;
      expect(s.end).toBeGreaterThan(s.start);
      expect(ticksToSeconds(secondsToTicks(s.start, FPS25, 'nearest'))).toBeCloseTo(s.start, 6);
      expect(ticksToSeconds(secondsToTicks(s.end, FPS25, 'nearest'))).toBeCloseTo(s.end, 6);
      if (i > 0) {
        expect(s.start).toBeGreaterThanOrEqual(set.segments[i - 1]!.end - 1e-9);
      }
    }
  });
});
