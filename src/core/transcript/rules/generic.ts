// spec: FEATURES §2.5, LOCALIZATION §3.2
export interface LanguageRules {
  readonly lang: string;
  readonly wordJoiner: string;
  readonly splitByChars: boolean;
  readonly noBreakAfterWords: ReadonlySet<string>;
  readonly preferBreakBeforeWords: ReadonlySet<string>;
  readonly abbreviations: ReadonlySet<string>;
  readonly units: ReadonlySet<string>;
  shouldKeepTogether(prevText: string, nextText: string): boolean;
  isNoBreakEndingWord(wordText: string): boolean;
  isSentenceEnd(wordText: string): boolean;
  preferBreakAfter(prevText: string, nextText: string): boolean;
}

export function stripLeadingPunct(word: string): string {
  return word.replace(/^[\p{P}\p{S}\s]+/u, '');
}

export function stripEdgePunct(word: string): string {
  return word.replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '');
}

export function isNumericToken(word: string): boolean {
  const cleaned = stripEdgePunct(word);
  return cleaned.length > 0 && /^\d+(?:[.,]\d+)?$/.test(cleaned);
}

const SENTENCE_END_PUNCT_RE = /[.?!…。？！]+["'”»’)\]]*$/u;
const CLAUSE_END_PUNCT_RE = /[,;:、，；：—–-]+["'”»’)\]]*$/u;

export function createBaseLanguageRules(config: {
  lang: string;
  wordJoiner?: string;
  splitByChars?: boolean;
  noBreakAfterWords: readonly string[];
  preferBreakBeforeWords: readonly string[];
  abbreviations: readonly string[];
  units: readonly string[];
  keepTogetherExtra?: (prevText: string, nextText: string) => boolean;
}): LanguageRules {
  const noBreakSet = new Set(config.noBreakAfterWords.map((w) => w.toLowerCase()));
  const preferBeforeSet = new Set(config.preferBreakBeforeWords.map((w) => w.toLowerCase()));
  const abbrevSet = new Set(config.abbreviations.map((a) => a.toLowerCase()));
  const unitSet = new Set(config.units.map((u) => u.toLowerCase()));

  const isNoBreakEndingWord = (wordText: string): boolean => {
    const trimmed = stripLeadingPunct(wordText.trim());
    if (!trimmed) return false;
    // If word has trailing sentence/clause punctuation, it is not a hanging preposition
    if (/[.,;:?!…]$/.test(trimmed)) return false;
    return noBreakSet.has(trimmed.toLowerCase());
  };

  const isAbbreviation = (wordText: string): boolean => {
    const cleaned = stripLeadingPunct(wordText.trim())
      .replace(/["'”»’)\]]+$/u, '')
      .toLowerCase();
    return abbrevSet.has(cleaned);
  };

  const shouldKeepTogether = (prevText: string, nextText: string): boolean => {
    if (isNoBreakEndingWord(prevText)) return true;
    // Number + number (e.g. "1 000") or number + unit (e.g. "5 min", "10 zł")
    if (isNumericToken(prevText)) {
      if (isNumericToken(nextText)) return true;
      const nextUnit = stripLeadingPunct(nextText.trim())
        .replace(/[,;:?!…"'”»’)\]]+$/u, '')
        .toLowerCase();
      if (unitSet.has(nextUnit) || unitSet.has(nextUnit.replace(/\.$/, ''))) {
        return true;
      }
    }
    if (isAbbreviation(prevText)) return true;
    if (config.keepTogetherExtra?.(prevText, nextText)) return true;
    return false;
  };

  const isSentenceEnd = (wordText: string): boolean => {
    const trimmed = wordText.trim();
    if (!SENTENCE_END_PUNCT_RE.test(trimmed)) return false;
    if (isAbbreviation(trimmed)) return false;
    return true;
  };

  const preferBreakAfter = (prevText: string, nextText: string): boolean => {
    if (CLAUSE_END_PUNCT_RE.test(prevText.trim())) return true;
    const nextNorm = stripEdgePunct(nextText.trim()).toLowerCase();
    return preferBeforeSet.has(nextNorm);
  };

  return {
    lang: config.lang,
    wordJoiner: config.wordJoiner ?? ' ',
    splitByChars: config.splitByChars ?? false,
    noBreakAfterWords: noBreakSet,
    preferBreakBeforeWords: preferBeforeSet,
    abbreviations: abbrevSet,
    units: unitSet,
    shouldKeepTogether,
    isNoBreakEndingWord,
    isSentenceEnd,
    preferBreakAfter,
  };
}

export const GENERIC_RULES: LanguageRules = createBaseLanguageRules({
  lang: 'generic',
  noBreakAfterWords: [],
  preferBreakBeforeWords: [
    'and',
    'or',
    'but',
    'that',
    'which',
    'because',
    'while',
    'when',
    'where',
    'if',
    'although',
    'since',
    'unless',
    'until',
  ],
  abbreviations: [
    'mr.',
    'mrs.',
    'ms.',
    'dr.',
    'prof.',
    'st.',
    'vs.',
    'etc.',
    'e.g.',
    'i.e.',
    'inc.',
    'ltd.',
    'approx.',
    'no.',
  ],
  units: [
    '%',
    '$',
    '€',
    '£',
    'ms',
    's',
    'sec',
    'min',
    'hr',
    'hrs',
    'h',
    'km',
    'm',
    'cm',
    'mm',
    'kg',
    'g',
    'lb',
    'lbs',
    'oz',
    'mb',
    'gb',
    'tb',
    'kb',
    'fps',
    'px',
    'hz',
    'khz',
    'db',
    'usd',
    'eur',
    'gbp',
    'am',
    'pm',
  ],
});
