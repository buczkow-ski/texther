// spec: FEATURES §2.6, LOCALIZATION §3.4
import { createId } from '../util/ids';
import { err, ok, type Result } from '../util/result';
import type { TranscriptWord } from './schema';

export type ReplaceMode = 'word' | 'phrase' | 'regex';

export interface ReplaceRule {
  id: string;
  from: string;
  to: string;
  mode: ReplaceMode;
  caseSensitive: boolean;
  enabled: boolean;
}

export interface ReplaceDictionary {
  version: 1;
  rules: ReplaceRule[];
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function validateReplaceRule(rule: ReplaceRule): Result<ReplaceRule, string> {
  if (!rule.id || typeof rule.id !== 'string') {
    return err('ReplaceRule.id must be a non-empty string');
  }
  if (!rule.from || typeof rule.from !== 'string') {
    return err('ReplaceRule.from must be a non-empty string');
  }
  if (typeof rule.to !== 'string') {
    return err('ReplaceRule.to must be a string');
  }
  if (rule.mode !== 'word' && rule.mode !== 'phrase' && rule.mode !== 'regex') {
    return err(`Invalid ReplaceRule.mode: "${String(rule.mode)}"`);
  }
  if (rule.mode === 'regex') {
    try {
      const flags = rule.caseSensitive ? 'gu' : 'gui';
      new RegExp(rule.from, flags);
    } catch (e) {
      return err(`Invalid regex "${rule.from}": ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return ok(rule);
}

function splitWordEdgePunct(text: string): { lead: string; core: string; trail: string } {
  const leadMatch = /^[\p{P}\p{S}\s]+/u.exec(text);
  const lead = leadMatch ? leadMatch[0] : '';
  const afterLead = text.slice(lead.length);
  const trailMatch = /[\p{P}\p{S}\s]+$/u.exec(afterLead);
  const trail = trailMatch ? trailMatch[0] : '';
  const core = trail.length > 0 ? afterLead.slice(0, -trail.length) : afterLead;
  return { lead, core, trail };
}

function applyWordRule(words: TranscriptWord[], rule: ReplaceRule): TranscriptWord[] {
  const flags = rule.caseSensitive ? 'gu' : 'gui';
  // Unicode letter boundaries (?<!\p{L}) and (?!\p{L}) work accurately for Polish & all Unicode letters
  const pattern = new RegExp(`(?<!\\p{L})${escapeRegExp(rule.from)}(?!\\p{L})`, flags);
  return words.map((w) => {
    pattern.lastIndex = 0;
    const nextText = w.text.replace(pattern, rule.to);
    if (nextText === w.text) return w;
    const updated: TranscriptWord = {
      ...w,
      text: nextText,
      replaced: w.replaced ?? w.text,
    };
    return updated;
  });
}

function applyRegexRule(words: TranscriptWord[], rule: ReplaceRule): TranscriptWord[] {
  let pattern: RegExp;
  try {
    const flags = rule.caseSensitive ? 'gu' : 'gui';
    pattern = new RegExp(rule.from, flags);
  } catch {
    return words;
  }
  return words.map((w) => {
    pattern.lastIndex = 0;
    const nextText = w.text.replace(pattern, rule.to);
    if (nextText === w.text) return w;
    return {
      ...w,
      text: nextText,
      replaced: w.replaced ?? w.text,
    };
  });
}

function applyPhraseRule(words: TranscriptWord[], rule: ReplaceRule): TranscriptWord[] {
  const phraseTokens = rule.from
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (phraseTokens.length === 0) return words;
  if (phraseTokens.length === 1) {
    return applyWordRule(words, { ...rule, from: phraseTokens[0] ?? rule.from, mode: 'word' });
  }

  const cmp = (a: string, b: string): boolean =>
    rule.caseSensitive ? a === b : a.toLocaleLowerCase() === b.toLocaleLowerCase();

  const out: TranscriptWord[] = [];
  let idx = 0;
  while (idx < words.length) {
    if (idx + phraseTokens.length <= words.length) {
      let matched = true;
      for (let k = 0; k < phraseTokens.length; k++) {
        const w = words[idx + k];
        const target = phraseTokens[k];
        if (!w || !target) {
          matched = false;
          break;
        }
        const parts = splitWordEdgePunct(w.text);
        // Middle words must not have trailing punctuation breaking the phrase unless exact match
        const tokenMatched = cmp(w.text, target) || cmp(parts.core, target);
        if (!tokenMatched) {
          matched = false;
          break;
        }
        if (k > 0 && parts.lead.length > 0 && !cmp(w.text, target)) {
          matched = false;
          break;
        }
        if (k < phraseTokens.length - 1 && parts.trail.length > 0 && !cmp(w.text, target)) {
          matched = false;
          break;
        }
      }

      if (matched) {
        const first = words[idx]!;
        const last = words[idx + phraseTokens.length - 1]!;
        const firstParts = splitWordEdgePunct(first.text);
        const lastParts = splitWordEdgePunct(last.text);
        const keepLead = !cmp(first.text, phraseTokens[0]!) ? firstParts.lead : '';
        const keepTrail = !cmp(last.text, phraseTokens[phraseTokens.length - 1]!)
          ? lastParts.trail
          : '';
        const originalJoined = words
          .slice(idx, idx + phraseTokens.length)
          .map((w) => w.replaced ?? w.text)
          .join(' ');
        const avgP =
          words
            .slice(idx, idx + phraseTokens.length)
            .reduce((acc, w) => acc + w.p, 0) / phraseTokens.length;

        const merged: TranscriptWord = {
          i: out.length,
          text: `${keepLead}${rule.to}${keepTrail}`,
          start: first.start,
          end: last.end,
          p: avgP,
          seg: first.seg,
          replaced: originalJoined,
        };
        if (first.lead !== undefined) merged.lead = first.lead;
        if (last.trail !== undefined) merged.trail = last.trail;
        out.push(merged);
        idx += phraseTokens.length;
        continue;
      }
    }
    const curr = words[idx]!;
    out.push({ ...curr, i: out.length });
    idx += 1;
  }

  return out;
}

export function applyReplaceRules(
  words: readonly TranscriptWord[],
  dictionary: ReplaceDictionary,
): TranscriptWord[] {
  let current: TranscriptWord[] = words.map((w) => ({ ...w }));
  for (const rule of dictionary.rules) {
    if (!rule.enabled || rule.from.length === 0) continue;
    if (rule.mode === 'word') {
      current = applyWordRule(current, rule);
    } else if (rule.mode === 'phrase') {
      current = applyPhraseRule(current, rule);
    } else if (rule.mode === 'regex') {
      current = applyRegexRule(current, rule);
    }
  }
  return current.map((w, idx) => ({ ...w, i: idx }));
}

export function buildInitialPrompt(
  dictionary: ReplaceDictionary,
  userPrompt = '',
  maxDictChars = 200,
): string {
  const seen = new Set<string>();
  const terms: string[] = [];
  let len = 0;

  for (const rule of dictionary.rules) {
    if (!rule.enabled) continue;
    const to = rule.to.trim();
    if (!to || seen.has(to)) continue;
    const sep = terms.length > 0 ? 2 : 0;
    if (len + sep + to.length > maxDictChars) break;
    seen.add(to);
    terms.push(to);
    len += sep + to.length;
  }

  const dictPart = terms.join(', ');
  const userPart = userPrompt.trim();
  if (dictPart && userPart) return `${dictPart}. ${userPart}`;
  return dictPart || userPart;
}

function csvEscape(field: string): string {
  if (/[",\r\n]/.test(field)) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

function parseCsvRows(csv: string): Result<string[][], string> {
  const input = csv.startsWith('\uFEFF') ? csv.slice(1) : csv;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        if (field.length > 0) return err('Unexpected quote inside unquoted CSV field');
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (input[i + 1] === '\n') i += 1;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (inQuotes) return err('Unterminated quoted field in CSV');
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return ok(rows);
}

export function exportDictionaryCsv(dictionary: ReplaceDictionary): string {
  const lines = ['from,to,mode,caseSensitive'];
  for (const r of dictionary.rules) {
    lines.push(
      [
        csvEscape(r.from),
        csvEscape(r.to),
        csvEscape(r.mode),
        r.caseSensitive ? 'true' : 'false',
      ].join(','),
    );
  }
  return lines.join('\r\n') + '\r\n';
}

export function importDictionaryCsv(
  csv: string,
  makeId: () => string = () => createId('rep'),
): Result<ReplaceDictionary, string> {
  const rowsRes = parseCsvRows(csv);
  if (!rowsRes.ok) return rowsRes;

  const nonEmpty = rowsRes.value.filter(
    (r) => !(r.length === 1 && (r[0] ?? '').trim() === ''),
  );
  if (nonEmpty.length === 0) {
    return ok({ version: 1, rules: [] });
  }

  let startIdx = 0;
  const header = nonEmpty[0]!;
  if (
    header.length >= 2 &&
    (header[0] ?? '').trim().toLowerCase() === 'from' &&
    (header[1] ?? '').trim().toLowerCase() === 'to'
  ) {
    startIdx = 1;
  }

  const rules: ReplaceRule[] = [];
  for (let i = startIdx; i < nonEmpty.length; i++) {
    const r = nonEmpty[i]!;
    if (r.length < 2) {
      return err(`CSV row ${i + 1} must have at least 2 columns (from,to)`);
    }
    const from = r[0] ?? '';
    const to = r[1] ?? '';
    const modeRaw = (r[2] ?? 'word').trim().toLowerCase();
    if (modeRaw !== 'word' && modeRaw !== 'phrase' && modeRaw !== 'regex') {
      return err(`CSV row ${i + 1}: invalid mode "${modeRaw}"`);
    }
    const csRaw = (r[3] ?? 'false').trim().toLowerCase();
    const caseSensitive = csRaw === 'true' || csRaw === '1' || csRaw === 'yes';

    const rule: ReplaceRule = {
      id: makeId(),
      from,
      to,
      mode: modeRaw,
      caseSensitive,
      enabled: true,
    };
    const valid = validateReplaceRule(rule);
    if (!valid.ok) {
      return err(`CSV row ${i + 1}: ${valid.error}`);
    }
    rules.push(valid.value);
  }

  return ok({ version: 1, rules });
}
