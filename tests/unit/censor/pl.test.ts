// spec: LOCALIZATION §3.4, §5, FEATURES §9.3 (Polish Censor: inflections, no ł→l folding, ASCII second pass)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getCensorLanguage } from '../../../src/core/censor/data/languages';
import {
  matchProfanity,
  parseProfanityList,
  type CensorWordInput,
} from '../../../src/core/censor/match';
import {
  normalizeCensorToken,
  normalizePolishSecondPass,
} from '../../../src/core/censor/normalize';

const ROOT = resolve(__dirname, '..', '..', '..');
const PL_LIST_RAW = readFileSync(resolve(ROOT, 'assets', 'profanity', 'pl.txt'), 'utf8');

function mkWords(tokens: string[]): CensorWordInput[] {
  return tokens.map((text, idx) => ({
    id: idx + 1,
    text,
    start: idx * 0.6,
    end: idx * 0.6 + 0.3,
  }));
}

describe('LOCALIZATION §3.4 & §5 — Polish Auto Censor', () => {
  const plList = parseProfanityList(PL_LIST_RAW, 'pl');

  it('keeps diacritic folding OFF for Polish and NEVER folds ł to l', () => {
    const info = getCensorLanguage('pl');
    expect(info?.foldDiacritics).toBe(false);
    expect(info?.secondPassAsciiFold).toBe(true);

    // Primary pass preserves all Polish diacritics
    expect(normalizeCensorToken('Gówno', { lang: 'pl' })).toBe('gówno');
    expect(normalizeCensorToken('Łódź', { lang: 'pl' })).toBe('łódź');

    // Second pass strips combining marks (ą→a, ó→o, ź→z) WITHOUT folding ł→l!
    expect(normalizePolishSecondPass('Łódź')).toBe('łodz');
    expect(normalizePolishSecondPass('zażółć')).toBe('zazołc');
    expect(normalizePolishSecondPass('kurwą')).toBe('kurwa');
  });

  it('catches Polish inflections via curated prefixes', () => {
    const words = mkWords([
      'O',
      'kurwa',
      'kurwy',
      'kurwie',
      'kurwami',
      'pierdolić',
      'pierdolony',
      'pierdoła',
      'zjebany',
      'chujowy',
      'piździe',
      'gówno',
    ]);
    const hits = matchProfanity(words, [plList]);
    const hitIds = hits.flatMap((h) => h.wordIds);

    expect(hitIds).not.toContain(1); // "O" is clean
    // Words 2..12 are all inflected Polish profanities
    for (let id = 2; id <= 12; id++) {
      expect(hitIds, `Expected Polish word #${id} (${words[id - 1]?.text}) to be censored`).toContain(id);
    }
  });

  it('respects Polish allow-list so legitimate words are never false positives', () => {
    const words = mkWords([
      'duplikat',
      'duplikacja',
      'duplikować',
      'dupleks',
      'kurczak',
      'kura',
      'kurier',
      'kurs',
      'pedałować',
    ]);
    const hits = matchProfanity(words, [plList]);
    expect(hits).toEqual([]);
  });

  it('does not fold ł→l against an ASCII-only l-list entry, but still matches ASCII second pass for combining marks', () => {
    const customPl = parseProfanityList(
      '# Source: test\n# License: MIT\nklon*\npizd*\npiźd*\n',
      'pl',
    );
    const words = mkWords([
      'kłon', // has ł -> MUST NOT fold to klon!
      'pizdą', // combining mark ą -> second pass folds to pizda -> matches ASCII pizd*!
    ]);
    const hits = matchProfanity(words, [customPl]);
    expect(hits.map((h) => h.wordIds)).toEqual([[2]]);
  });
});
