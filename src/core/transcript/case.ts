// spec: FEATURES §2.2, LOCALIZATION §3.2
import type { CaptionCaseMode } from './schema';

const LANG_TO_LOCALE: Readonly<Record<string, string>> = {
  pl: 'pl-PL',
  en: 'en-US',
  tr: 'tr-TR',
  az: 'az-AZ',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  lt: 'lt-LT',
  el: 'el-GR',
};

export function resolveLocaleTag(language?: string): string {
  if (!language) return 'en-US';
  const trimmed = language.trim();
  if (trimmed.includes('-') || trimmed.includes('_')) {
    return trimmed.replace('_', '-');
  }
  return LANG_TO_LOCALE[trimmed.toLowerCase()] ?? trimmed;
}

export function transformCase(text: string, mode: CaptionCaseMode, language = 'en'): string {
  if (mode === 'as-is' || text.length === 0) return text;
  const locale = resolveLocaleTag(language);
  if (mode === 'upper') {
    return text.toLocaleUpperCase(locale);
  }
  if (mode === 'lower') {
    return text.toLocaleLowerCase(locale);
  }
  // 'sentence': lowercase everything, then uppercase first letter of string & after [.?!…]
  const lowered = text.toLocaleLowerCase(locale);
  return lowered.replace(
    /(^|[.?!…]\s+)(\p{L})/gu,
    (_m, prefix: string, ch: string) => prefix + ch.toLocaleUpperCase(locale),
  );
}

const TRAILING_PUNCT_RE = /[.,;:。、，；：]+$/u;
const TRAILING_ALL_PUNCT_RE = /[.,;:!?…。「」』）】、，；：！？]+$/u;

export function removeTrailingPunctuation(text: string, stripQuestionExclamation = false): string {
  const re = stripQuestionExclamation ? TRAILING_ALL_PUNCT_RE : TRAILING_PUNCT_RE;
  return text.replace(re, '');
}

export function applyCaptionTextTransform(
  lines: readonly string[],
  opts: {
    caseMode?: CaptionCaseMode;
    removeTrailingPunctuation?: boolean;
    language?: string;
  },
): string[] {
  const mode = opts.caseMode ?? 'as-is';
  const lang = opts.language ?? 'en';
  const result = lines.map((line) => transformCase(line, mode, lang));
  if (opts.removeTrailingPunctuation && result.length > 0) {
    const lastIdx = result.length - 1;
    const last = result[lastIdx];
    if (last !== undefined) {
      result[lastIdx] = removeTrailingPunctuation(last);
    }
  }
  return result;
}
