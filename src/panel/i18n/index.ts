// spec: LOCALIZATION §2 (ICU MessageFormat subset + Intl.PluralRules Polish one/few/many/other + pseudo-locale)
import enMessages from './en.json';
import plMessages from './pl.json';

export type SupportedLocale = 'en' | 'pl';

export interface I18n {
  readonly locale: SupportedLocale;
  readonly pseudo: boolean;
  t(key: string, vars?: Record<string, string | number>): string;
}

const CATALOGS: Record<SupportedLocale, Record<string, string>> = {
  en: enMessages,
  pl: plMessages,
};

const PSEUDO_MAP: Record<string, string> = {
  a: 'ą', e: 'ę', i: 'í', o: 'ó', u: 'ú', c: 'ć', l: 'ł', n: 'ń', s: 'ś', z: 'ż',
  A: 'Ą', E: 'Ę', I: 'Í', O: 'Ó', U: 'Ú', C: 'Ć', L: 'Ł', N: 'Ń', S: 'Ś', Z: 'Ż',
};

export function toPseudoLocale(str: string): string {
  const mapped = [...str].map((ch) => PSEUDO_MAP[ch] ?? ch).join('');
  const padLen = Math.max(2, Math.round(str.length * 0.35));
  return `[${mapped} ${'·'.repeat(padLen)}]`;
}

export function resolveLocale(
  setting: 'auto' | 'en' | 'pl',
  candidates: readonly (string | undefined)[] = [],
): SupportedLocale {
  if (setting === 'pl' || setting === 'en') return setting;
  for (const c of candidates) {
    if (!c) continue;
    const norm = c.toLowerCase();
    if (norm.startsWith('pl')) return 'pl';
    if (norm.startsWith('en')) return 'en';
  }
  return 'en';
}

function findMatchingBrace(str: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseBranches(body: string): Map<string, string> {
  const map = new Map<string, string>();
  let i = 0;
  while (i < body.length) {
    while (i < body.length && /\s/.test(body[i]!)) i++;
    if (i >= body.length) break;
    const keyStart = i;
    while (i < body.length && !/[\s{]/.test(body[i]!)) i++;
    const key = body.slice(keyStart, i);
    while (i < body.length && /\s/.test(body[i]!)) i++;
    if (body[i] !== '{') break;
    const end = findMatchingBrace(body, i);
    if (end === -1) break;
    map.set(key, body.slice(i + 1, end));
    i = end + 1;
  }
  return map;
}

export function formatIcu(
  pattern: string,
  locale: string,
  vars: Record<string, string | number> = {},
  pluralNumber?: number,
): string {
  const pr = new Intl.PluralRules(locale);
  let out = '';
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === '#' && pluralNumber !== undefined) {
      out += new Intl.NumberFormat(locale).format(pluralNumber);
      i++;
      continue;
    }
    if (ch !== '{') {
      out += ch;
      i++;
      continue;
    }
    const closeIdx = findMatchingBrace(pattern, i);
    if (closeIdx === -1) {
      out += pattern.slice(i);
      break;
    }
    const inner = pattern.slice(i + 1, closeIdx);
    const firstComma = inner.indexOf(',');
    if (firstComma === -1) {
      const name = inner.trim();
      const val = vars[name];
      out += val !== undefined ? String(val) : `{${name}}`;
      i = closeIdx + 1;
      continue;
    }
    const varName = inner.slice(0, firstComma).trim();
    const rest = inner.slice(firstComma + 1);
    const secondComma = rest.indexOf(',');
    if (secondComma === -1) {
      out += `{${inner}}`;
      i = closeIdx + 1;
      continue;
    }
    const kind = rest.slice(0, secondComma).trim();
    const branchesRaw = rest.slice(secondComma + 1);
    const branches = parseBranches(branchesRaw);

    if (kind === 'plural') {
      const n = Number(vars[varName] ?? 0);
      const exactKey = `=${n}`;
      const cat = pr.select(n);
      const chosen = branches.get(exactKey) ?? branches.get(cat) ?? branches.get('other') ?? '';
      out += formatIcu(chosen, locale, vars, n);
    } else if (kind === 'select') {
      const val = String(vars[varName] ?? '');
      const chosen = branches.get(val) ?? branches.get('other') ?? '';
      out += formatIcu(chosen, locale, vars, pluralNumber);
    } else {
      out += String(vars[varName] ?? '');
    }
    i = closeIdx + 1;
  }

  return out;
}

export function createI18n(
  locale: SupportedLocale,
  opts?: { messages?: Record<string, string>; pseudo?: boolean },
): I18n {
  const dict = opts?.messages ?? CATALOGS[locale];
  const pseudo = Boolean(opts?.pseudo);
  const intlLocale = locale === 'pl' ? 'pl-PL' : 'en-US';

  return {
    locale,
    pseudo,
    t(key: string, vars?: Record<string, string | number>): string {
      const raw = dict[key] ?? CATALOGS.en[key] ?? key;
      const formatted = formatIcu(raw, intlLocale, vars);
      return pseudo ? toPseudoLocale(formatted) : formatted;
    },
  };
}
