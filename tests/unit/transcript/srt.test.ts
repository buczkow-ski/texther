// spec: FEATURES §2.3, LOCALIZATION §4, §5
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import type { TranscriptJson } from '../../../src/core/transcript/schema';
import { segmentCaptions } from '../../../src/core/transcript/segment';
import {
  formatSrtTimestamp,
  parseSrt,
  parseVtt,
  UTF8_BOM,
  writeSrt,
  writeVtt,
} from '../../../src/core/transcript/srt';

const FIXTURES = resolve(__dirname, '../../fixtures/transcripts');
const FPS25 = STANDARD_FRAME_RATES['25']!;

describe('FEATURES §2.3 & LOCALIZATION §4 SRT/VTT writer & parser', () => {
  it('writes byte-exact UTF-8 BOM + CRLF SRT golden for pl-vlog fixture with Polish diacritics', () => {
    const tr = JSON.parse(readFileSync(resolve(FIXTURES, 'pl-vlog.json'), 'utf8')) as TranscriptJson;
    const caps = segmentCaptions(
      tr.words,
      { language: 'pl', maxCharsPerLine: 42, maxLines: 2, cutAware: false },
      [],
      FPS25,
    );
    const srt = writeSrt(caps);

    expect(srt.startsWith(UTF8_BOM)).toBe(true);
    expect(srt).toContain('\r\n');
    // Must not contain stray bare LF
    expect(srt.replace(/\r\n/g, '')).not.toContain('\n');

    const expectedGolden =
      UTF8_BOM +
      [
        '1',
        '00:00:00,200 --> 00:00:04,000',
        'Cześć, dziś pokażę wam',
        'w Łodzi np. żółty budynek.',
        '',
        '2',
        '00:00:04,800 --> 00:00:08,800',
        'Bilet kosztuje 10 zł',
        'i mamy 5 min do godz. 12.',
        '',
        '3',
        '00:00:09,600 --> 00:00:12,880',
        'Zażółć gęślą jaźń z 1 000 widzów!',
        '',
      ].join('\r\n');

    expect(srt).toBe(expectedGolden);

    // Round-trip parse
    const parsed = parseSrt(srt);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toHaveLength(3);
      expect(parsed.value[2]!.text).toBe('Zażółć gęślą jaźń z 1 000 widzów!');
      expect(parsed.value[0]!.start).toBeCloseTo(0.2, 3);
      expect(parsed.value[0]!.end).toBeCloseTo(4.0, 3);
    }
  });

  it('round-trips VTT including Polish diacritics and handles MM:SS.mmm shorthand', () => {
    const cues = [
      { start: 0.5, end: 2.25, lines: ['Żółta łódź', 'na Wiśle'] },
      { start: 3.0, end: 5.125, lines: ['Koniec testu.'] },
    ];
    const vtt = writeVtt(cues);
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);

    const parsed = parseVtt(vtt);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toHaveLength(2);
      expect(parsed.value[0]!.lines).toEqual(['Żółta łódź', 'na Wiśle']);
      expect(parsed.value[1]!.end).toBeCloseTo(5.125, 3);
    }

    const shortVtt = 'WEBVTT\n\nNOTE comment\n\ncue-1\n01:02.500 --> 01:05.000\nHello\n';
    const shortRes = parseVtt(shortVtt);
    expect(shortRes.ok).toBe(true);
    if (shortRes.ok) {
      expect(shortRes.value[0]!.start).toBeCloseTo(62.5, 3);
      expect(shortRes.value[0]!.end).toBeCloseTo(65.0, 3);
    }
  });

  it('formats timestamps and rejects malformed SRT/VTT inputs', () => {
    expect(formatSrtTimestamp(3661.045)).toBe('01:01:01,045');
    expect(parseSrt('1\nINVALID TIMING\nHello').ok).toBe(false);
    expect(parseSrt('1\n00:00:05,000 --> 00:00:02,000\nReversed').ok).toBe(false);
    expect(parseVtt('NOT A VTT FILE').ok).toBe(false);
  });
});
