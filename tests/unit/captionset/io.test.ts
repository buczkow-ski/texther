// spec: FEATURES §2.9, MCP_INTEGRATION §5, PLAN Phase 4
import { describe, expect, it } from 'vitest';
import { exportCaptionSet, importCaptionSet } from '../../../src/core/captionset/io';
import { createCaptionSet } from '../../../src/core/captionset/model';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { UTF8_BOM } from '../../../src/core/transcript/srt';
import { createIdFactory } from '../../../src/core/util/ids';

const FPS25 = STANDARD_FRAME_RATES['25']!;

describe('FEATURES §2.9 CaptionSet io (SRT / VTT / JSON / TXT round-trip)', () => {
  const sample = createCaptionSet({
    id: 'cset_io',
    name: 'Napisy PL',
    projectKey: 'pk_io',
    sequenceId: 'seq_io',
    language: 'pl',
    createdAt: '2026-12-02T12:00:00.000Z',
    segments: [
      { id: 'seg_1', start: 0.4, end: 2.0, text: 'Cześć,\nzażółć gęślą jaźń!' },
      { id: 'seg_2', start: 2.4, end: 4.8, text: 'Drugi napis z Łodzi.' },
    ],
  });

  const meta = {
    name: 'Imported',
    projectKey: 'pk_io',
    sequenceId: 'seq_io',
    language: 'pl',
    frameRate: FPS25,
    idFactory: createIdFactory(1),
  };

  it('round-trips SRT with BOM + CRLF and Polish characters', () => {
    const srt = exportCaptionSet(sample, 'srt');
    expect(srt.startsWith(UTF8_BOM)).toBe(true);
    expect(srt).toContain('\r\n');

    const imported = importCaptionSet(srt, 'srt', meta);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.value.segments).toHaveLength(2);
      expect(imported.value.segments[0]!.text).toBe('Cześć,\nzażółć gęślą jaźń!');
      expect(imported.value.segments[1]!.text).toBe('Drugi napis z Łodzi.');
      expect(imported.value.segments[0]!.start).toBeCloseTo(0.4, 3);
      expect(imported.value.segments[1]!.end).toBeCloseTo(4.8, 3);
      expect(imported.value.segments[0]!.words?.length).toBeGreaterThan(0);
    }
  });

  it('round-trips VTT', () => {
    const vtt = exportCaptionSet(sample, 'vtt');
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);

    const imported = importCaptionSet(vtt, 'vtt', meta);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.value.segments).toHaveLength(2);
      expect(imported.value.segments[1]!.text).toBe('Drugi napis z Łodzi.');
    }
  });

  it('round-trips JSON losslessly and exports clean TXT', () => {
    const json = exportCaptionSet(sample, 'json');
    const imported = importCaptionSet(json, 'json', meta);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.value).toEqual(sample);
    }

    const txt = exportCaptionSet(sample, 'txt');
    expect(txt).toBe('Cześć,\nzażółć gęślą jaźń!\n\nDrugi napis z Łodzi.\n');

    expect(importCaptionSet('{invalid json', 'json', meta).ok).toBe(false);
    expect(importCaptionSet('{"format":"wrong"}', 'json', meta).ok).toBe(false);
  });
});
