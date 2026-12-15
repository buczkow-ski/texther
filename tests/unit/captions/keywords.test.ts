// spec: FEATURES §1.4.2, LOCALIZATION §3.4
import { describe, expect, it } from 'vitest';
import { getStopwords, STOPWORD_LANGUAGES } from '../../../src/core/captions/data/stopwords';
import { pickKeywords, scoreKeywordWord } from '../../../src/core/captions/keywords';

describe('FEATURES §1.4.2 Auto-keyword scoring & 12-language stopwords', () => {
  it('bundles 12 stopword languages with ~250 Polish stopwords', () => {
    expect(STOPWORD_LANGUAGES).toHaveLength(12);
    const plStop = getStopwords('pl');
    expect(plStop.size).toBeGreaterThanOrEqual(220);
    expect(plStop.has('ponieważ')).toBe(true);
    expect(plStop.has('który')).toBe(true);
    // Unsupported language -> empty set (no stopword filter)
    expect(getStopwords('sw').size).toBe(0);
  });

  it('scores words according to FEATURES §1.4.2 rules', () => {
    // stopword alone -> 0
    expect(scoreKeywordWord('the', { language: 'en' })).toBe(0);
    expect(scoreKeywordWord('oraz', { language: 'pl' })).toBe(0);

    // non-stopword short -> +1
    expect(scoreKeywordWord('video', { language: 'en' })).toBe(1);

    // non-stopword length >= 7 -> +1 (non-stop) +1 (len>=7) = 2
    expect(scoreKeywordWord('montażu', { language: 'pl' })).toBe(2);

    // ALL-CAPS + non-stopword -> +2 +1 = 3
    expect(scoreKeywordWord('FREE', { language: 'en' })).toBe(3);

    // Number/currency/percent + non-stopword -> +3 +1 = 4
    expect(scoreKeywordWord('100%', { language: 'en' })).toBe(4);
    expect(scoreKeywordWord('50zł', { language: 'pl' })).toBe(4);

    // Followed by `!` adds +1
    expect(scoreKeywordWord('BOOM!', { language: 'en' })).toBe(4);
  });

  it('picks at most 1 keyword by default and breaks ties in favour of the longer word', () => {
    const picked = pickKeywords(
      [
        { id: 0, text: 'the' },
        { id: 1, text: 'cat' }, // score 1, len 3
        { id: 2, text: 'tiger' }, // score 1, len 5 -> wins tie!
      ],
      { language: 'en', maxKeywords: 1 },
    );
    expect([...picked]).toEqual([2]);

    const numberWins = pickKeywords(
      [
        { id: 0, text: 'incredible' }, // score 2
        { id: 1, text: '2026' }, // score 4
        { id: 2, text: 'WOW!' }, // score 4 (ALL-CAPS +2, non-stop +1, ! +1), len 3 vs len 4
      ],
      { language: 'en', maxKeywords: 2 },
    );
    expect([...numberWins]).toEqual([1, 2]);
  });
});
