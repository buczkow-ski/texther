// spec: FEATURES §9.3, LOCALIZATION §3.4 (Censor text normalization & leetspeak)
import { getCensorLanguage } from './data/languages';

const LEET_MAP: Readonly<Record<string, string>> = {
  '@': 'a',
  '4': 'a',
  '3': 'e',
  '1': 'i',
  '!': 'i',
  '0': 'o',
  $: 's',
  '5': 's',
  '7': 't',
};

const HAS_LETTER_RE = /\p{L}/u;
// Strip leading/trailing punctuation except leetspeak chars when adjacent to letters (handled carefully)
const LEADING_PUNCT_RE = /^[\p{P}\p{S}\s]+/u;
const TRAILING_PUNCT_RE = /[\p{P}\p{S}\s]+$/u;

function localeLowercase(text: string, lang: string): string {
  const code = lang.toLowerCase();
  if (code === 'tr' || code === 'az') {
    return text.toLocaleLowerCase(code);
  }
  return text.toLowerCase();
}

function stripEdgePunctPreservingLeet(token: string): string {
  // Keep leading/trailing leetspeak characters (@, $, !) only if token also contains letters
  const hasLetter = HAS_LETTER_RE.test(token);
  if (!hasLetter) {
    return token.replace(LEADING_PUNCT_RE, '').replace(TRAILING_PUNCT_RE, '');
  }
  // Strip outer punctuation that is NOT a leetspeak symbol (@, $, !)
  return token
    .replace(/^(?![@$!])[\p{P}\p{S}\s]+/u, '')
    .replace(/(?<![@$!])[\p{P}\p{S}\s]+$/u, '')
    // Strip trailing '!' if it's sentence punctuation at the end (e.g. "fuck!" -> "fuck", not "fucki")
    .replace(/!+$/, '');
}

export function applyLeetspeak(token: string): string {
  if (!HAS_LETTER_RE.test(token)) return token;
  let out = '';
  for (let i = 0; i < token.length; i++) {
    const ch = token[i]!;
    out += LEET_MAP[ch] ?? ch;
  }
  return out;
}

/**
 * Strips NFD combining marks WITHOUT folding Polish ł/Ł → l.
 * (U+0142 `ł` does not decompose under NFD, so this naturally preserves `ł`!)
 */
export function stripCombiningDiacritics(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
}

export function isPureAscii(text: string): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

export interface NormalizeOptions {
  lang: string;
  /** Override per-language diacritic folding flag if specified. */
  foldDiacritics?: boolean;
  /** Apply leetspeak mapping (default true). */
  leetspeak?: boolean;
}

export function normalizeCensorToken(raw: string, opts: NormalizeOptions): string {
  const langInfo = getCensorLanguage(opts.lang);
  const fold = opts.foldDiacritics ?? (langInfo ? langInfo.foldDiacritics : false);
  const useLeet = opts.leetspeak ?? true;

  let s = raw.normalize('NFKC');
  s = localeLowercase(s, opts.lang);
  s = stripEdgePunctPreservingLeet(s);
  if (fold) {
    s = stripCombiningDiacritics(s);
  }
  if (useLeet) {
    s = applyLeetspeak(s);
  }
  // Final cleanup of any remaining outer punctuation
  s = s.replace(LEADING_PUNCT_RE, '').replace(TRAILING_PUNCT_RE, '');
  return s;
}

/**
 * Polish second-pass ASCII normalization (LOCALIZATION §3.4):
 * Strips combining diacritics (ą→a, ć→c, ę→e, ń→n, ó→o, ś→s, ź→z, ż→z)
 * WITHOUT folding `ł` → `l`.
 */
export function normalizePolishSecondPass(raw: string): string {
  return normalizeCensorToken(raw, { lang: 'pl', foldDiacritics: true, leetspeak: true });
}
