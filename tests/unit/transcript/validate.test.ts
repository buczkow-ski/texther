// spec: FEATURES §2.4, PLAN Phase 4
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findWhisperLanguage,
  getWhisperLanguageLabel,
  WHISPER_LANGUAGES,
} from '../../../src/core/transcript/data/whisper-languages';
import { validateTranscript } from '../../../src/core/transcript/validate';

const FIXTURES = resolve(__dirname, '../../fixtures/transcripts');

function loadRaw(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(FIXTURES, name), 'utf8')) as Record<string, unknown>;
}

describe('FEATURES §2.4 validateTranscript & 99 whisper languages', () => {
  it('accepts all 5 valid transcript fixtures', () => {
    for (const file of ['en-podcast.json', 'pl-vlog.json', 'zh-short.json', 'th-short.json', 'cuts.json']) {
      const res = validateTranscript(loadRaw(file));
      expect(res.ok, `${file}: ${res.ok ? '' : res.error}`).toBe(true);
    }
  });

  it('rejects 10 distinct malformed transcript fixtures', () => {
    const base = loadRaw('en-podcast.json');
    const clone = () => JSON.parse(JSON.stringify(base)) as Record<string, unknown>;

    const cases: Array<[string, unknown]> = [
      ['non-object', 'not-an-object'],
      ['wrong format', { ...clone(), format: 'wrong.format' }],
      ['wrong version', { ...clone(), version: 2 }],
      ['invalid createdAt', { ...clone(), createdAt: 'not-a-date' }],
      ['bad engine model', { ...clone(), engine: { ...(base['engine'] as object), model: 'giant' } }],
      ['bad task', { ...clone(), task: 'summarize' }],
      [
        'word start > end',
        (() => {
          const c = clone();
          (c['words'] as Array<Record<string, unknown>>)[0]!['start'] = 2.0;
          return c;
        })(),
      ],
      [
        'overlapping words',
        (() => {
          const c = clone();
          (c['words'] as Array<Record<string, unknown>>)[1]!['start'] = 0.3;
          return c;
        })(),
      ],
      [
        'word index mismatch',
        (() => {
          const c = clone();
          (c['words'] as Array<Record<string, unknown>>)[1]!['i'] = 99;
          return c;
        })(),
      ],
      [
        'word exceeds durationSec + 1',
        (() => {
          const c = clone();
          (c['words'] as Array<Record<string, unknown>>)[22]!['end'] = 999;
          return c;
        })(),
      ],
    ];

    expect(cases).toHaveLength(10);
    for (const [label, payload] of cases) {
      const res = validateTranscript(payload);
      expect(res.ok, `Expected failure for "${label}"`).toBe(false);
    }
  });

  it('contains exactly 99 unique Whisper languages including pl — Polski', () => {
    expect(WHISPER_LANGUAGES).toHaveLength(99);
    const codes = new Set(WHISPER_LANGUAGES.map((l) => l.code));
    expect(codes.size).toBe(99);
    expect(findWhisperLanguage('pl')).toEqual({
      code: 'pl',
      name: 'Polish',
      nativeName: 'Polski',
    });
    expect(getWhisperLanguageLabel('pl')).toBe('pl — Polski');
    expect(findWhisperLanguage('pl-PL')?.code).toBe('pl');
  });
});
