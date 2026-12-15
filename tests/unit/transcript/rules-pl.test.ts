// spec: FEATURES §2.5, LOCALIZATION §3.2, §5
import { describe, expect, it } from 'vitest';
import { buildCards, type CaptionWord } from '../../../src/core/captions/reels-layout';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { getLanguageRules, PL_RULES } from '../../../src/core/transcript/rules/index';
import type { TranscriptWord } from '../../../src/core/transcript/schema';
import { segmentCaptions } from '../../../src/core/transcript/segment';

const FPS25 = STANDARD_FRAME_RATES['25']!;

function makeWords(texts: string[], step = 0.25, gap = 0.04): TranscriptWord[] {
  let t = 0.2;
  return texts.map((text, i) => {
    const start = Math.round(t * 1000) / 1000;
    const end = Math.round((t + step) * 1000) / 1000;
    t = end + gap;
    return { i, text, start, end, p: 0.98, seg: 0 };
  });
}

describe('LOCALIZATION §3.2 Polish caption typography rules (sierotki, abbreviations, number+unit)', () => {
  it('recognises all Polish sierotki (a, i, o, u, w, z) case-insensitively', () => {
    for (const s of ['a', 'i', 'o', 'u', 'w', 'z', 'A', 'I', 'O', 'U', 'W', 'Z']) {
      expect(PL_RULES.isNoBreakEndingWord(s)).toBe(true);
      expect(PL_RULES.shouldKeepTogether(s, 'domu')).toBe(true);
    }
    expect(PL_RULES.isNoBreakEndingWord('dom')).toBe(false);
    expect(getLanguageRules('pl-PL').lang).toBe('pl');
  });

  it('never leaves a Polish sierotka at the end of a wrapped line in segmentCaptions', () => {
    // Carefully sized so naive midpoint split would put "w" at the end of line 1
    const words = makeWords([
      'Dzisiaj',
      'spotkamy',
      'się',
      'w',
      'Krakowie',
      'oraz',
      'zwiedzimy',
      'zamek.',
    ]);
    const caps = segmentCaptions(
      words,
      { maxCharsPerLine: 26, maxLines: 2, language: 'pl', cutAware: false },
      [],
      FPS25,
    );
    expect(caps.length).toBeGreaterThan(0);
    for (const cap of caps) {
      for (const line of cap.lines) {
        const lastTok = line.trim().split(/\s+/).pop() ?? '';
        expect(PL_RULES.isNoBreakEndingWord(lastTok)).toBe(false);
      }
    }
  });

  it('moves a hanging sierotka from the end of a caption to the start of the next caption when gap < 300ms', () => {
    const words = makeWords(['Rozmawiamy', 'o', 'filmach', 'i', 'montażu', 'wideo.'], 0.25, 0.05);
    const caps = segmentCaptions(
      words,
      { maxCharsPerLine: 20, maxLines: 1, language: 'pl', cutAware: false, minDurationSec: 0.4 },
      [],
      FPS25,
    );
    expect(caps.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < caps.length - 1; i++) {
      const lastLine = caps[i]!.lines[caps[i]!.lines.length - 1] ?? '';
      const lastWord = lastLine.trim().split(/\s+/).pop() ?? '';
      expect(PL_RULES.isNoBreakEndingWord(lastWord)).toBe(false);
    }
  });

  it('does not treat Polish abbreviations (np., m.in., tzn., itd., ul., godz.) as sentence ends', () => {
    for (const abbr of ['np.', 'm.in.', 'tzn.', 'itd.', 'ul.', 'godz.']) {
      expect(PL_RULES.isSentenceEnd(abbr)).toBe(false);
      expect(PL_RULES.shouldKeepTogether(abbr, 'test')).toBe(true);
    }
    expect(PL_RULES.isSentenceEnd('koniec.')).toBe(true);
    expect(PL_RULES.isSentenceEnd('naprawdę?')).toBe(true);
    expect(PL_RULES.isSentenceEnd('super!')).toBe(true);

    // Sentence with >= 3 words before "np." must NOT force a sentence-end split after "np."
    const words = makeWords(['Mamy', 'wiele', 'opcji', 'np.', 'kolor', 'biały.']);
    const caps = segmentCaptions(
      words,
      { maxCharsPerLine: 42, maxLines: 2, language: 'pl', cutAware: false },
      [],
      FPS25,
    );
    expect(caps.length).toBe(1);
  });

  it('keeps number+unit pairs (5 min, 10 zł) and grouped numbers (1 000) together on the same line', () => {
    expect(PL_RULES.shouldKeepTogether('5', 'min')).toBe(true);
    expect(PL_RULES.shouldKeepTogether('10', 'zł')).toBe(true);
    expect(PL_RULES.shouldKeepTogether('1', '000')).toBe(true);

    const words = makeWords(['To', 'kosztuje', 'dokładnie', '10', 'zł', 'za', '5', 'min', 'pracy.']);
    const caps = segmentCaptions(
      words,
      { maxCharsPerLine: 25, maxLines: 2, language: 'pl', cutAware: false },
      [],
      FPS25,
    );
    const allLines = caps.flatMap((c) => c.lines);
    expect(allLines.some((l) => l.includes('10 zł'))).toBe(true);
    expect(allLines.some((l) => l.includes('5 min'))).toBe(true);
  });

  it('respects Czech and Slovak single-letter preposition rules (k, s, v, z, o, u, a, i)', () => {
    const cs = getLanguageRules('cs');
    const sk = getLanguageRules('sk');
    for (const s of ['k', 's', 'v', 'z', 'o', 'u', 'a', 'i']) {
      expect(cs.isNoBreakEndingWord(s)).toBe(true);
      expect(sk.isNoBreakEndingWord(s)).toBe(true);
    }
  });

  it('respects Polish sierotki in Reels buildCards (no card/line ends with a single-letter word)', () => {
    const raw = makeWords(['Idziemy', 'dzisiaj', 'w', 'góry', 'z', 'ekipą'], 0.25, 0.04);
    const captionWords: CaptionWord[] = raw.map((w) => ({
      id: w.i,
      text: w.text,
      start: w.start,
      end: w.end,
      keyword: false,
    }));
    const cards = buildCards(
      captionWords,
      { maxWordsPerCard: 3, maxCharsPerLine: 18, maxLines: 2, language: 'pl' },
      FPS25,
      'pl',
    );
    expect(cards.length).toBeGreaterThanOrEqual(2);
    for (const card of cards) {
      for (const line of card.lines) {
        const lastWord = line.words[line.words.length - 1]?.text ?? '';
        expect(PL_RULES.isNoBreakEndingWord(lastWord)).toBe(false);
      }
    }
  });
});
