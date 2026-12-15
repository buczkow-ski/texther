// spec: FEATURES §1.4.2, LOCALIZATION §3.4
import { resolveLocaleTag } from '../transcript/case';
import { getStopwords, isStopword } from './data/stopwords';

export interface KeywordCandidate {
  id: number;
  text: string;
}

export interface KeywordScoreOptions {
  language?: string;
  followedByExclamation?: boolean;
}

export interface PickKeywordsOptions {
  language?: string;
  maxKeywords?: number; // default 1, range 0..3
  minScore?: number; // default 1
}

const NUMBER_CURRENCY_PCT_RE = /(?:\d|[%$€£¥]|\bzł\b|\bpln\b|\beur\b|\busd\b)/iu;

function stripPunct(text: string): string {
  return text.replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '');
}

function isAllCaps(core: string, locale: string): boolean {
  const lettersOnly = core.replace(/[^\p{L}]/gu, '');
  if (lettersOnly.length < 2) return false;
  return (
    lettersOnly === lettersOnly.toLocaleUpperCase(locale) &&
    lettersOnly !== lettersOnly.toLocaleLowerCase(locale)
  );
}

/**
 * Auto-keyword scoring per FEATURES §1.4.2:
 * - number/currency/percent: +3
 * - ALL-CAPS in source: +2
 * - length >= 7: +1
 * - not a stopword (12 supported languages; others -> no stopword filter): +1
 * - followed by `!`: +1
 */
export function scoreKeywordWord(word: string, opts?: KeywordScoreOptions): number {
  const trimmed = word.trim();
  if (!trimmed) return 0;
  const language = opts?.language ?? 'en';
  const locale = resolveLocaleTag(language);
  const core = stripPunct(trimmed);
  if (!core) return 0;

  let score = 0;

  if (NUMBER_CURRENCY_PCT_RE.test(trimmed)) {
    score += 3;
  }

  if (isAllCaps(core, locale)) {
    score += 2;
  }

  const cleanLen = Array.from(core).length;
  if (cleanLen >= 7) {
    score += 1;
  }

  const stopwords = getStopwords(language);
  if (stopwords.size === 0) {
    // Unsupported language -> no stopword filter; award +1 for non-empty content words
    score += 1;
  } else if (!isStopword(core, language)) {
    score += 1;
  }

  if (opts?.followedByExclamation || /!+["'”»’)\]]*$/.test(trimmed)) {
    score += 1;
  }

  return score;
}

/**
 * Picks up to `maxKeywords` (default 1, clamped 0..3) keyword IDs from a card/group of words.
 * Ties go to the longer word (then earlier position).
 */
export function pickKeywords(
  words: readonly KeywordCandidate[],
  opts?: PickKeywordsOptions,
): Set<number> {
  const maxKeywords = Math.max(0, Math.min(3, opts?.maxKeywords ?? 1));
  const minScore = opts?.minScore ?? 1;
  if (maxKeywords === 0 || words.length === 0) return new Set();

  const language = opts?.language ?? 'en';
  const scored = words.map((w, idx) => {
    const core = stripPunct(w.text.trim());
    return {
      id: w.id,
      score: scoreKeywordWord(w.text, { language }),
      length: Array.from(core).length,
      idx,
    };
  });

  const eligible = scored.filter((s) => s.score >= minScore);
  eligible.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.length !== a.length) return b.length - a.length;
    return a.idx - b.idx;
  });

  return new Set(eligible.slice(0, maxKeywords).map((s) => s.id));
}
