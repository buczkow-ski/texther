// spec: FEATURES §2.6, LOCALIZATION §3.2, §3.4, §5
import { describe, expect, it } from 'vitest';
import {
  applyCaptionTextTransform,
  removeTrailingPunctuation,
  transformCase,
} from '../../../src/core/transcript/case';
import {
  applyReplaceRules,
  buildInitialPrompt,
  exportDictionaryCsv,
  importDictionaryCsv,
  validateReplaceRule,
  type ReplaceDictionary,
} from '../../../src/core/transcript/replace';
import type { TranscriptWord } from '../../../src/core/transcript/schema';

function w(i: number, text: string, start: number, end: number): TranscriptWord {
  return { i, text, start, end, p: 0.98, seg: 0 };
}

describe('LOCALIZATION §3.2 & §3.4 Polish casing and \\p{L} replace rules', () => {
  it('applies locale-aware Polish upper/lower/sentence casing (ł->Ł, ż->Ż, ą->Ą, ć->Ć)', () => {
    expect(transformCase('zażółć gęślą jaźń', 'upper', 'pl')).toBe('ZAŻÓŁĆ GĘŚLĄ JAŹŃ');
    expect(transformCase('ZAŻÓŁĆ GĘŚLĄ JAŹŃ', 'lower', 'pl')).toBe('zażółć gęślą jaźń');
    expect(transformCase('ŁÓDŹ. żÓŁTY DOM!', 'sentence', 'pl')).toBe('Łódź. Żółty dom!');
    expect(transformCase('Nie zmieniam', 'as-is', 'pl')).toBe('Nie zmieniam');
  });

  it('removes trailing punctuation cleanly while preserving question/exclamation marks by default', () => {
    expect(removeTrailingPunctuation('Witaj świecie.')).toBe('Witaj świecie');
    expect(removeTrailingPunctuation('Sprawdź to,')).toBe('Sprawdź to');
    expect(removeTrailingPunctuation('Naprawdę?')).toBe('Naprawdę?');
    expect(removeTrailingPunctuation('Naprawdę?', true)).toBe('Naprawdę');
    expect(
      applyCaptionTextTransform(['Cześć,', 'w Łodzi.'], {
        caseMode: 'upper',
        removeTrailingPunctuation: true,
        language: 'pl',
      }),
    ).toEqual(['CZEŚĆ,', 'W ŁODZI']);
  });

  it('matches Polish whole words using \\p{L} Unicode boundaries (not ASCII \\b)', () => {
    const words = [
      w(0, 'premiera', 0, 0.4),
      w(1, 'premierami', 0.4, 0.8),
      w(2, 'łódź,', 0.8, 1.2),
      w(3, 'łódźka', 1.2, 1.6),
      w(4, 'żółć.', 1.6, 2.0),
    ];
    const dict: ReplaceDictionary = {
      version: 1,
      rules: [
        { id: 'r1', from: 'premiera', to: 'Premiere', mode: 'word', caseSensitive: false, enabled: true },
        { id: 'r2', from: 'łódź', to: 'Łódź', mode: 'word', caseSensitive: true, enabled: true },
        { id: 'r3', from: 'żółć', to: 'ŻÓŁĆ', mode: 'word', caseSensitive: false, enabled: true },
      ],
    };

    const res = applyReplaceRules(words, dict);
    expect(res[0]!.text).toBe('Premiere');
    expect(res[0]!.replaced).toBe('premiera');
    // Partial match inside longer word must NOT replace
    expect(res[1]!.text).toBe('premierami');
    expect(res[1]!.replaced).toBeUndefined();
    // Polish diacritic word followed by comma must replace cleanly
    expect(res[2]!.text).toBe('Łódź,');
    expect(res[2]!.replaced).toBe('łódź,');
    // Word with Polish suffix must NOT match whole-word rule
    expect(res[3]!.text).toBe('łódźka');
    // Polish diacritic word followed by dot
    expect(res[4]!.text).toBe('ŻÓŁĆ.');
  });

  it('merges phrase matches keeping first start and last end, and supports regex mode', () => {
    const words = [
      w(0, 'używam', 0.0, 0.4),
      w(1, 'adobe', 0.4, 0.8),
      w(2, 'premiera', 0.8, 1.3),
      w(3, 'pro,', 1.3, 1.6),
      w(4, 'v25', 1.6, 2.0),
    ];
    const dict: ReplaceDictionary = {
      version: 1,
      rules: [
        {
          id: 'p1',
          from: 'adobe premiera pro',
          to: 'Adobe Premiere Pro',
          mode: 'phrase',
          caseSensitive: false,
          enabled: true,
        },
        {
          id: 'rx1',
          from: 'v(\\d+)',
          to: 'wersja $1',
          mode: 'regex',
          caseSensitive: false,
          enabled: true,
        },
        {
          id: 'disabled',
          from: 'używam',
          to: 'IGNORED',
          mode: 'word',
          caseSensitive: false,
          enabled: false,
        },
      ],
    };

    const res = applyReplaceRules(words, dict);
    expect(res).toHaveLength(3);
    expect(res[0]!.text).toBe('używam');
    expect(res[1]!.text).toBe('Adobe Premiere Pro,');
    expect(res[1]!.start).toBe(0.4);
    expect(res[1]!.end).toBe(1.6);
    expect(res[1]!.replaced).toBe('adobe premiera pro,');
    expect(res[2]!.text).toBe('wersja 25');
    expect(res.map((x) => x.i)).toEqual([0, 1, 2]);
  });

  it('round-trips CSV export/import and builds bounded initialPrompt', () => {
    const dict: ReplaceDictionary = {
      version: 1,
      rules: [
        { id: '1', from: 'premiera', to: 'Premiere Pro', mode: 'word', caseSensitive: false, enabled: true },
        { id: '2', from: 'zażółć, gęślą', to: 'Zażółć "gęślą"', mode: 'phrase', caseSensitive: true, enabled: true },
        { id: '3', from: '\\d+zl', to: 'PLN', mode: 'regex', caseSensitive: false, enabled: true },
      ],
    };

    const csv = exportDictionaryCsv(dict);
    const parsed = importDictionaryCsv(csv);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.rules).toHaveLength(3);
      expect(parsed.value.rules[0]!.from).toBe('premiera');
      expect(parsed.value.rules[1]!.to).toBe('Zażółć "gęślą"');
      expect(parsed.value.rules[1]!.caseSensitive).toBe(true);
      expect(parsed.value.rules[2]!.mode).toBe('regex');
    }

    const prompt = buildInitialPrompt(dict, 'Montaż wideo', 200);
    expect(prompt).toContain('Premiere Pro');
    expect(prompt.endsWith('Montaż wideo')).toBe(true);

    // Invalid regex rejected by validator
    expect(
      validateReplaceRule({
        id: 'bad',
        from: '[unclosed',
        to: 'x',
        mode: 'regex',
        caseSensitive: false,
        enabled: true,
      }).ok,
    ).toBe(false);
  });
});
