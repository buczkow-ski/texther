// spec: FEATURES §9.3, LOCALIZATION §3.4 (Profanity list parser & matcher)
import { getCensorLanguage } from './data/languages';
import {
  isPureAscii,
  normalizeCensorToken,
  normalizePolishSecondPass,
} from './normalize';

export interface CensorWordInput {
  id: number;
  text: string;
  start: number;
  end: number;
}

export interface CensorHit {
  wordIds: number[];
  start: number;
  end: number;
  term: string;
  lang: string;
}

export interface CustomCensorWord {
  text: string;
  mode: 'exact' | 'prefix' | 'contains';
}

export interface CustomCensorConfig {
  version: 1;
  words: CustomCensorWord[];
  allow: string[];
}

export interface CompiledProfanityList {
  lang: string;
  headerSource?: string;
  headerLicense?: string;
  exact: Set<string>;
  exactAscii: Set<string>;
  prefixes: string[];
  prefixesAscii: string[];
  contains: string[];
  containsAscii: string[];
  phrases: string[][];
  phrasesAscii: string[][];
  allow: Set<string>;
  cjkOrThai: boolean;
  secondPassAsciiFold: boolean;
}

export function parseProfanityList(rawText: string, lang: string): CompiledProfanityList {
  const info = getCensorLanguage(lang);
  const fold = info ? info.foldDiacritics : false;
  const cjkOrThai = info ? info.cjkOrThai : false;
  const secondPassAsciiFold = info ? info.secondPassAsciiFold : false;

  const exact = new Set<string>();
  const exactAscii = new Set<string>();
  const prefixes: string[] = [];
  const prefixesAscii: string[] = [];
  const contains: string[] = [];
  const containsAscii: string[] = [];
  const phrases: string[][] = [];
  const phrasesAscii: string[][] = [];
  const allow = new Set<string>();

  let headerSource: string | undefined;
  let headerLicense: string | undefined;

  const lines = rawText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#')) {
      const srcM = line.match(/^#\s*source\s*:\s*(.+)$/i);
      if (srcM && srcM[1]) headerSource = srcM[1].trim();
      const licM = line.match(/^#\s*licen[cs]e\s*:\s*(.+)$/i);
      if (licM && licM[1]) headerLicense = licM[1].trim();
      continue;
    }

    // Allow-list directives inside .txt: `@allow word` or `!allow word`
    const allowMatch = line.match(/^(?:@allow|!allow)\s+(.+)$/i);
    if (allowMatch && allowMatch[1]) {
      const normAllow = normalizeCensorToken(allowMatch[1].trim(), {
        lang,
        foldDiacritics: fold,
        leetspeak: false,
      });
      if (normAllow) allow.add(normAllow);
      continue;
    }

    if (line.startsWith('*') && line.endsWith('*') && line.length >= 3) {
      const inner = normalizeCensorToken(line.slice(1, -1), { lang, foldDiacritics: fold, leetspeak: false });
      if (inner.length >= 4) {
        contains.push(inner);
        if (isPureAscii(inner)) containsAscii.push(inner);
      }
      continue;
    }

    if (line.endsWith('*') && !line.startsWith('*') && line.length >= 2) {
      const pref = normalizeCensorToken(line.slice(0, -1), { lang, foldDiacritics: fold, leetspeak: false });
      if (pref.length >= 2) {
        prefixes.push(pref);
        if (isPureAscii(pref)) prefixesAscii.push(pref);
      }
      continue;
    }

    if (/\s/.test(line)) {
      const parts = line
        .split(/\s+/)
        .map((p) => normalizeCensorToken(p, { lang, foldDiacritics: fold, leetspeak: false }))
        .filter(Boolean);
      if (parts.length >= 2) {
        phrases.push(parts);
        if (parts.every((p) => isPureAscii(p))) {
          phrasesAscii.push(parts);
        }
      } else if (parts.length === 1 && parts[0]) {
        exact.add(parts[0]);
        if (isPureAscii(parts[0])) exactAscii.add(parts[0]);
      }
      continue;
    }

    const norm = normalizeCensorToken(line, { lang, foldDiacritics: fold, leetspeak: false });
    if (!norm) continue;
    if (cjkOrThai) {
      contains.push(norm);
    } else {
      exact.add(norm);
      if (isPureAscii(norm)) exactAscii.add(norm);
    }
  }

  return {
    lang,
    ...(headerSource !== undefined ? { headerSource } : {}),
    ...(headerLicense !== undefined ? { headerLicense } : {}),
    exact,
    exactAscii,
    prefixes,
    prefixesAscii,
    contains,
    containsAscii,
    phrases,
    phrasesAscii,
    allow,
    cjkOrThai,
    secondPassAsciiFold,
  };
}

export function compileCustomCensorList(custom: CustomCensorConfig, lang = 'custom'): CompiledProfanityList {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  const contains: string[] = [];
  const phrases: string[][] = [];
  const allow = new Set<string>();

  for (const a of custom.allow) {
    const n = normalizeCensorToken(a, { lang, foldDiacritics: false, leetspeak: false });
    if (n) allow.add(n);
  }

  for (const w of custom.words) {
    const trimmed = w.text.trim();
    if (!trimmed) continue;
    if (w.mode === 'exact' && /\s/.test(trimmed)) {
      const parts = trimmed
        .split(/\s+/)
        .map((p) => normalizeCensorToken(p, { lang, foldDiacritics: false, leetspeak: false }))
        .filter(Boolean);
      if (parts.length >= 2) phrases.push(parts);
      continue;
    }
    const norm = normalizeCensorToken(trimmed, { lang, foldDiacritics: false, leetspeak: false });
    if (!norm) continue;
    if (w.mode === 'exact') exact.add(norm);
    else if (w.mode === 'prefix') prefixes.push(norm);
    else if (w.mode === 'contains' && norm.length >= 4) contains.push(norm);
  }

  return {
    lang,
    exact,
    exactAscii: new Set([...exact].filter(isPureAscii)),
    prefixes,
    prefixesAscii: prefixes.filter(isPureAscii),
    contains,
    containsAscii: contains.filter(isPureAscii),
    phrases,
    phrasesAscii: phrases.filter((p) => p.every(isPureAscii)),
    allow,
    cjkOrThai: false,
    secondPassAsciiFold: false,
  };
}

function matchSingleTokenAgainstList(
  token: string,
  list: CompiledProfanityList,
  asciiOnly: boolean,
): string | null {
  if (!token) return null;
  if (list.allow.has(token)) return null;

  const exactSet = asciiOnly ? list.exactAscii : list.exact;
  if (exactSet.has(token)) return token;

  const prefixArr = asciiOnly ? list.prefixesAscii : list.prefixes;
  for (let i = 0; i < prefixArr.length; i++) {
    const p = prefixArr[i]!;
    if (token.startsWith(p)) return `${p}*`;
  }

  const containsArr = asciiOnly ? list.containsAscii : list.contains;
  for (let i = 0; i < containsArr.length; i++) {
    const c = containsArr[i]!;
    if (token.includes(c)) return list.cjkOrThai ? c : `*${c}*`;
  }

  return null;
}

export interface MatchProfanityOptions {
  mergeGapMs?: number; // default 50 (FEATURES §9.3)
  extraAllow?: readonly string[];
}

export function matchProfanity(
  words: readonly CensorWordInput[],
  lists: readonly CompiledProfanityList[],
  opts: MatchProfanityOptions = {},
): CensorHit[] {
  if (words.length === 0 || lists.length === 0) return [];
  const mergeGapSec = Math.max(0, opts.mergeGapMs ?? 50) * 0.001;

  const globalAllow = new Set<string>();
  for (const list of lists) {
    for (const a of list.allow) globalAllow.add(a);
  }
  if (opts.extraAllow) {
    for (const a of opts.extraAllow) {
      const norm = normalizeCensorToken(a, { lang: 'en', foldDiacritics: false, leetspeak: false });
      if (norm) globalAllow.add(norm);
    }
  }

  const rawHits: CensorHit[] = [];

  for (const list of lists) {
    const info = getCensorLanguage(list.lang);
    const fold = info ? info.foldDiacritics : false;
    const normTokens = words.map((w) =>
      normalizeCensorToken(w.text, { lang: list.lang, foldDiacritics: fold, leetspeak: true }),
    );
    const secondPassTokens = list.secondPassAsciiFold
      ? words.map((w) => normalizePolishSecondPass(w.text))
      : null;

    // 1. Phrase matching over consecutive words
    const matchedIndices = new Set<number>();
    for (let i = 0; i < words.length; i++) {
      for (const phrase of list.phrases) {
        if (i + phrase.length > words.length) continue;
        let allMatch = true;
        for (let k = 0; k < phrase.length; k++) {
          if (normTokens[i + k] !== phrase[k]) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          const slice = words.slice(i, i + phrase.length);
          const joined = slice.map((w) => w.text.toLowerCase()).join(' ');
          if (!globalAllow.has(joined)) {
            rawHits.push({
              wordIds: slice.map((w) => w.id),
              start: slice[0]!.start,
              end: slice[slice.length - 1]!.end,
              term: phrase.join(' '),
              lang: list.lang,
            });
            for (let k = 0; k < phrase.length; k++) matchedIndices.add(i + k);
          }
        }
      }

      if (secondPassTokens && list.phrasesAscii.length > 0) {
        for (const phrase of list.phrasesAscii) {
          if (i + phrase.length > words.length) continue;
          let allMatch = true;
          for (let k = 0; k < phrase.length; k++) {
            if (secondPassTokens[i + k] !== phrase[k]) {
              allMatch = false;
              break;
            }
          }
          if (allMatch) {
            const slice = words.slice(i, i + phrase.length);
            rawHits.push({
              wordIds: slice.map((w) => w.id),
              start: slice[0]!.start,
              end: slice[slice.length - 1]!.end,
              term: phrase.join(' '),
              lang: list.lang,
            });
            for (let k = 0; k < phrase.length; k++) matchedIndices.add(i + k);
          }
        }
      }
    }

    // 2. Single-word matching
    for (let i = 0; i < words.length; i++) {
      if (matchedIndices.has(i)) continue;
      const tok = normTokens[i]!;
      if (!tok || globalAllow.has(tok)) continue;

      let term = matchSingleTokenAgainstList(tok, list, false);
      if (term === null && secondPassTokens) {
        const folded = secondPassTokens[i]!;
        if (folded && !globalAllow.has(folded) && !list.allow.has(folded)) {
          term = matchSingleTokenAgainstList(folded, list, true);
        }
      }

      if (term !== null) {
        const w = words[i]!;
        rawHits.push({
          wordIds: [w.id],
          start: w.start,
          end: w.end,
          term,
          lang: list.lang,
        });
      }
    }
  }

  if (rawHits.length === 0) return [];

  rawHits.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: CensorHit[] = [
    {
      wordIds: [...rawHits[0]!.wordIds],
      start: rawHits[0]!.start,
      end: rawHits[0]!.end,
      term: rawHits[0]!.term,
      lang: rawHits[0]!.lang,
    },
  ];

  for (let i = 1; i < rawHits.length; i++) {
    const curr = rawHits[i]!;
    const prev = merged[merged.length - 1]!;
    if (curr.start - prev.end <= mergeGapSec + 1e-9) {
      prev.end = Math.max(prev.end, curr.end);
      for (const id of curr.wordIds) {
        if (!prev.wordIds.includes(id)) prev.wordIds.push(id);
      }
      if (!prev.term.split(', ').includes(curr.term)) {
        prev.term = `${prev.term}, ${curr.term}`;
      }
    } else {
      merged.push({
        wordIds: [...curr.wordIds],
        start: curr.start,
        end: curr.end,
        term: curr.term,
        lang: curr.lang,
      });
    }
  }

  return merged;
}
