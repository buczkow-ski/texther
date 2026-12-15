// spec: FEATURES §12.3, LOCALIZATION §3.4 (Multi-language feedback timestamp & range extraction)
import {
  NOTES_TIME_WORDS,
  getTimeWords,
  type NotesLangCode,
  type TimeWordEntry,
} from './data/time-words';

export interface FeedbackItem {
  tcSec: number;
  endSec?: number;
  text: string;
  confidence: 'high' | 'medium' | 'low';
  rawMatch: string;
}

export interface ExtractFeedbackOptions {
  languages: NotesLangCode[] | 'auto';
  fps: number;
  sequenceDurationSec?: number;
}

/**
 * Normalizes non-ASCII decimal digits (Arabic-Indic, Persian, Devanagari, full-width)
 * to ASCII 0-9, unifies dashes (`–—−` -> `-`), and normalizes full-width punctuation.
 */
export function normalizeDigitsAndDashes(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0x0660 && code <= 0x0669) {
      out += String.fromCharCode(48 + (code - 0x0660));
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      out += String.fromCharCode(48 + (code - 0x06f0));
    } else if (code >= 0x0966 && code <= 0x096f) {
      out += String.fromCharCode(48 + (code - 0x0966));
    } else if (code >= 0xff10 && code <= 0xff19) {
      out += String.fromCharCode(48 + (code - 0xff10));
    } else if (code === 0xff1a) {
      out += ':';
    } else if (code === 0xff0e) {
      out += '.';
    } else if (code === 0x2013 || code === 0x2014 || code === 0x2212) {
      out += '-';
    } else {
      out += input[i]!;
    }
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function uniqueSortedByLenDesc(words: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const w of words) {
    const t = w.trim();
    if (t) seen.add(t);
  }
  return [...seen].sort((a, b) => b.length - a.length);
}

interface CompiledVocab {
  hourPattern: string;
  minutePattern: string;
  secondPattern: string;
  atPrefixPattern: string;
  atSuffixPattern: string;
  fromPattern: string;
  rangeConnectorPattern: string;
  trailingRangeSuffixPattern: string;
}

const POSTPOSITION_AT_WORDS = new Set(['पर', '에', 'で', 'に']);

function buildVocab(entries: readonly TimeWordEntry[]): CompiledVocab {
  // Universal compact ASCII units (1h2m3s, 90s) and '@' per FEATURES §12.3
  const hours: string[] = ['h'];
  const mins: string[] = ['m'];
  const secs: string[] = ['s'];
  const atPrefix: string[] = ['@'];
  const atSuffix: string[] = [];
  const froms: string[] = [];
  const rangeConns: string[] = [];
  const trailingRange: string[] = [];

  for (const e of entries) {
    hours.push(...e.hour);
    mins.push(...e.minute);
    secs.push(...e.second);
    for (const a of e.at) {
      if (a.startsWith('-') || a.startsWith("'")) {
        atSuffix.push(a);
      } else if (POSTPOSITION_AT_WORDS.has(a)) {
        atSuffix.push(a);
        atPrefix.push(a);
      } else {
        atPrefix.push(a);
      }
    }
    if (e.fromWords) {
      for (const f of e.fromWords) {
        if (!f.startsWith('-')) froms.push(f);
      }
    }
    for (const c of e.rangeConnectors) {
      if (c === '-' || c === '~' || c === '〜' || c === '～') continue;
      if (c === '까지' || c === '-ig' || c === '-e kadar' || c === 'तक') {
        trailingRange.push(c);
      }
      rangeConns.push(c);
    }
  }

  const alt = (arr: string[]): string => uniqueSortedByLenDesc(arr).map(escapeRe).join('|');
  // Unit token must not be immediately followed by another letter (except CJK/Korean/Japanese)
  const unitToken = (arr: string[]): string => {
    const sorted = uniqueSortedByLenDesc(arr);
    const parts = sorted.map((w) => {
      const esc = escapeRe(w);
      const isLatinOrAlpha = /\p{L}/u.test(w) && !/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(w);
      return isLatinOrAlpha ? `${esc}\\.?(?!\\p{L})` : `${esc}\\.?`;
    });
    return parts.join('|');
  };

  return {
    hourPattern: unitToken(hours),
    minutePattern: unitToken(mins),
    secondPattern: unitToken(secs),
    atPrefixPattern: alt(atPrefix),
    atSuffixPattern: alt(atSuffix),
    fromPattern: alt(froms),
    rangeConnectorPattern: alt(rangeConns),
    trailingRangeSuffixPattern: alt(trailingRange),
  };
}

interface ParsedTimestampAtom {
  sec: number;
  start: number;
  end: number;
  confidence: 'high' | 'medium';
}

function parseColonTimestamp(
  raw: string,
  fps: number,
  seqDurationSec?: number,
): number | null {
  // 4-part: H:MM:SS:FF or H:MM:SS;FF
  const m4 = raw.match(/^(\d{1,2}):(\d{2}):(\d{2})[:;](\d{2})$/);
  if (m4) {
    const h = Number(m4[1]);
    const m = Number(m4[2]);
    const s = Number(m4[3]);
    const f = Number(m4[4]);
    if (m >= 60 || s >= 60 || f >= Math.ceil(fps)) return null;
    return h * 3600 + m * 60 + s + f / fps;
  }

  // 3-part with drop-frame semicolon: MM:SS;FF
  const m3df = raw.match(/^(\d{1,2}):(\d{2});(\d{2})$/);
  if (m3df) {
    const m = Number(m3df[1]);
    const s = Number(m3df[2]);
    const f = Number(m3df[3]);
    if (m >= 60 || s >= 60 || f >= Math.ceil(fps)) return null;
    return m * 60 + s + f / fps;
  }

  // 3-part with fractional seconds: H:MM:SS.mmm
  const m3ms = raw.match(/^(\d{1,2}):(\d{2}):(\d{2})\.(\d{1,3})$/);
  if (m3ms) {
    const h = Number(m3ms[1]);
    const m = Number(m3ms[2]);
    const s = Number(m3ms[3]);
    const ms = Number(m3ms[4]!.padEnd(3, '0'));
    if (m >= 60 || s >= 60) return null;
    return h * 3600 + m * 60 + s + ms / 1000;
  }

  // 3-part colon: H:MM:SS vs MM:SS:FF (FEATURES §12.3 disambiguation)
  const m3 = raw.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
  if (m3) {
    const aStr = m3[1]!;
    const a = Number(aStr);
    const b = Number(m3[2]);
    const c = Number(m3[3]);
    if (b >= 60 || c >= 60) return null;

    const asHms = a * 3600 + b * 60 + c;
    const asMsf = a * 60 + b + c / fps;
    const canBeFrames = c < Math.ceil(fps);

    if (canBeFrames) {
      if (seqDurationSec !== undefined && asHms > seqDurationSec + 5 && asMsf <= seqDurationSec + 5) {
        return asMsf;
      }
      // 2-digit first group (e.g. "00:12:15", "01:23:10") disambiguates as MM:SS:FF when c < fps
      if (aStr.length === 2 && a < 60) {
        return asMsf;
      }
    }
    return asHms;
  }

  // 2-part: M:SS(.mmm)? (optional trailing "min"/"m" handled by caller)
  const m2 = raw.match(/^(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (m2) {
    const m = Number(m2[1]);
    const s = Number(m2[2]);
    const ms = m2[3] ? Number(m2[3].padEnd(3, '0')) : 0;
    if (s >= 60) return null;
    return m * 60 + s + ms / 1000;
  }

  return null;
}

function findAtomsInLine(
  line: string,
  vocab: CompiledVocab,
  fps: number,
  seqDurationSec?: number,
): ParsedTimestampAtom[] {
  const candidates: ParsedTimestampAtom[] = [];

  // 1. Colon timecodes (longest first): H:MM:SS[:;FF|.mmm], MM:SS:FF, M:SS(.mmm)?(min)?
  const colonRe =
    /(?<!\d)(\d{1,2}:\d{2}:\d{2}(?:[:;]\d{2}|\.\d{1,3})?|\d{1,2}:\d{2};\d{2}|\d{1,3}:\d{2}(?:\.\d{1,3})?)(?:\s*(?:min|m)\.?(?!\p{L}))?(?!\d)/giu;
  let m: RegExpExecArray | null;
  while ((m = colonRe.exec(line)) !== null) {
    const core = m[1]!;
    const sec = parseColonTimestamp(core, fps, seqDurationSec);
    if (sec !== null) {
      candidates.push({
        sec,
        start: m.index,
        end: m.index + m[0].length,
        confidence: 'high',
      });
    }
  }

  // 2. Unit / word forms: H hour [M min] [S sec] | M min [S sec] | S sec
  const hPart = `(?:(\\d{1,2})\\s*(?:${vocab.hourPattern}))`;
  const mPart = `(?:(\\d{1,3})\\s*(?:${vocab.minutePattern}))`;
  const sPart = `(?:(\\d{1,4})\\s*(?:${vocab.secondPattern}))`;

  // Combined H+M+S, H+M, H+S, M+S, H, M, S (longest match first)
  const unitRe = new RegExp(
    `(?<!\\d)(?:` +
      `${hPart}\\s*${mPart}\\s*${sPart}|` +
      `${hPart}\\s*${mPart}|` +
      `${hPart}\\s*${sPart}|` +
      `${mPart}\\s*${sPart}|` +
      `${hPart}|` +
      `${mPart}|` +
      `${sPart}` +
      `)`,
    'giu',
  );

  while ((m = unitRe.exec(line)) !== null) {
    let h = 0;
    let min = 0;
    let s = 0;
    let hasH = false;
    let hasM = false;
    let hasS = false;

    if (m[1] !== undefined && m[2] !== undefined && m[3] !== undefined) {
      h = Number(m[1]);
      min = Number(m[2]);
      s = Number(m[3]);
      hasH = hasM = hasS = true;
    } else if (m[4] !== undefined && m[5] !== undefined) {
      h = Number(m[4]);
      min = Number(m[5]);
      hasH = hasM = true;
    } else if (m[6] !== undefined && m[7] !== undefined) {
      h = Number(m[6]);
      s = Number(m[7]);
      hasH = hasS = true;
    } else if (m[8] !== undefined && m[9] !== undefined) {
      min = Number(m[8]);
      s = Number(m[9]);
      hasM = hasS = true;
    } else if (m[10] !== undefined) {
      h = Number(m[10]);
      hasH = true;
    } else if (m[11] !== undefined) {
      min = Number(m[11]);
      hasM = true;
    } else if (m[12] !== undefined) {
      s = Number(m[12]);
      hasS = true;
    }

    // Validate components: if combined (e.g. min+sec), sec must be < 60; if h+min, min < 60
    if (hasH && hasM && min >= 60) continue;
    if ((hasH || hasM) && hasS && s >= 60) continue;
    // Standalone minutes/seconds (e.g. "90s" or "120 sec") are explicitly allowed per FEATURES §12.3
    const sec = h * 3600 + min * 60 + s;

    // Avoid overlapping an already found colon timestamp
    const start = m.index;
    const end = m.index + m[0].length;
    const overlapsExisting = candidates.some((c) => start < c.end && end > c.start);
    if (!overlapsExisting) {
      candidates.push({ sec, start, end, confidence: 'high' });
    }
  }

  // 3. Dotted form M.SS ONLY when preceded by an "at"-word or "@" (FEATURES §12.3)
  if (vocab.atPrefixPattern) {
    const dottedRe = new RegExp(
      `(?:^|[\\s(\\[])(?:${vocab.atPrefixPattern})\\s*(\\d{1,3})\\.(\\d{2})(?!\\d)`,
      'giu',
    );
    while ((m = dottedRe.exec(line)) !== null) {
      const min = Number(m[1]);
      const s = Number(m[2]);
      if (s >= 60) continue;
      const numStr = `${m[1]}.${m[2]}`;
      const numIdx = m[0].lastIndexOf(numStr);
      const start = m.index + numIdx;
      const end = start + numStr.length;
      const overlapsExisting = candidates.some((c) => start < c.end && end > c.start);
      if (!overlapsExisting) {
        candidates.push({
          sec: min * 60 + s,
          start,
          end,
          confidence: 'medium',
        });
      }
    }
  }

  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  // Deduplicate overlapping spans (keep longest/first)
  const deduped: ParsedTimestampAtom[] = [];
  for (const c of candidates) {
    const prev = deduped[deduped.length - 1];
    if (prev && c.start < prev.end) continue;
    deduped.push(c);
  }
  return deduped;
}

function isRangeSeparatorBetween(between: string, vocab: CompiledVocab): boolean {
  const trimmed = between.trim();
  if (!trimmed) return false;
  if (/^(?:-|~|〜|～|-tól|-től)$/.test(trimmed)) return true;

  // Allow optional suffix on first timestamp (e.g. "-tól", "から", "부터") + connector
  const parts: string[] = ['-', '~', '〜', '～'];
  if (vocab.rangeConnectorPattern) parts.push(vocab.rangeConnectorPattern);

  const re = new RegExp(
    `^(?:(?:-tól|-től|'den|'dan|부터|から|से)?\\s*(?:${parts.join('|')})\\s*(?:\\s*[-~〜～])?)$`,
    'iu',
  );
  return re.test(trimmed);
}

function stripLeadingMarkerPrefix(
  line: string,
  spanStart: number,
  vocab: CompiledVocab,
): number {
  const before = line.slice(0, spanStart);
  const words = [vocab.fromPattern, vocab.atPrefixPattern].filter(Boolean).join('|');
  if (!words) return spanStart;
  const re = new RegExp(`(?:^|[\\s(\\[])(?:${words})\\s*$`, 'iu');
  const m = before.match(re);
  if (!m) return spanStart;
  // Keep leading space/bracket if it preceded the word
  const matched = m[0];
  const leadingWs = matched.match(/^[\s([]/);
  return spanStart - matched.length + (leadingWs ? 1 : 0);
}

function extendTrailingSuffix(
  line: string,
  spanEnd: number,
  vocab: CompiledVocab,
): number {
  const after = line.slice(spanEnd);
  const suffixes = [vocab.atSuffixPattern, vocab.trailingRangeSuffixPattern].filter(Boolean).join('|');
  if (!suffixes) return spanEnd;
  const re = new RegExp(`^\\s*(?:${suffixes})(?!\\p{L})`, 'iu');
  const m = after.match(re);
  if (m) return spanEnd + m[0].length;
  return spanEnd;
}

function cleanFeedbackText(line: string, removeStart: number, removeEnd: number): string {
  // Also absorb wrapping [] or () immediately around the timestamp
  let s = removeStart;
  let e = removeEnd;
  while (s > 0 && e < line.length) {
    const lc = line[s - 1];
    const rc = line[e];
    if ((lc === '[' && rc === ']') || (lc === '(' && rc === ')')) {
      s -= 1;
      e += 1;
    } else {
      break;
    }
  }

  const combined = `${line.slice(0, s)} ${line.slice(e)}`;
  return combined
    .replace(/^[\s\-:–—•*.,;]+/, '')
    .replace(/[\s\-:–—]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isBulletLine(line: string): boolean {
  return /^\s*(?:[-*•+]|\d+[.)])\s+/.test(line);
}

/**
 * Extracts timestamped feedback items (points and ranges) from client notes in up to 27 languages.
 */
export function extractFeedback(
  rawText: string,
  opts: ExtractFeedbackOptions,
): FeedbackItem[] {
  const fps = Number.isFinite(opts.fps) && opts.fps > 0 ? opts.fps : 25;
  const entries: readonly TimeWordEntry[] =
    opts.languages === 'auto'
      ? NOTES_TIME_WORDS
      : opts.languages.map((code) => getTimeWords(code));
  const vocab = buildVocab(entries);

  const normalized = normalizeDigitsAndDashes(rawText);
  const lines = normalized.split(/\r?\n/);
  const items: FeedbackItem[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const atoms = findAtomsInLine(line, vocab, fps, opts.sequenceDurationSec);

    // Filter out-of-range atoms when sequenceDurationSec is known (FEATURES §12.3)
    const validAtoms =
      opts.sequenceDurationSec !== undefined
        ? atoms.filter((a) => a.sec <= opts.sequenceDurationSec! + 5)
        : atoms;

    if (validAtoms.length === 0) {
      // If the line had an out-of-range timestamp (filtered out by sequenceDurationSec), skip it completely
      if (atoms.length > 0) continue;
      // Continuation line attaches to previous item unless it starts with a bullet
      if (items.length > 0 && !isBulletLine(line)) {
        const prev = items[items.length - 1]!;
        prev.text = prev.text ? `${prev.text}\n${line}` : line;
      }
      continue;
    }

    const first = validAtoms[0]!;
    let endSec: number | undefined;
    let spanStart = first.start;
    let spanEnd = first.end;
    let confidence: FeedbackItem['confidence'] = first.confidence;

    // Check if first + second atom form a range
    if (validAtoms.length >= 2) {
      const second = validAtoms[1]!;
      const between = line.slice(first.end, second.start);
      if (second.sec >= first.sec && isRangeSeparatorBetween(between, vocab)) {
        endSec = second.sec;
        spanEnd = second.end;
        if (second.confidence === 'medium' && confidence === 'high') {
          confidence = 'medium';
        }
      }
    }

    spanStart = stripLeadingMarkerPrefix(line, spanStart, vocab);
    spanEnd = extendTrailingSuffix(line, spanEnd, vocab);

    const rawMatch = line.slice(spanStart, spanEnd).trim();
    const text = cleanFeedbackText(line, spanStart, spanEnd);

    items.push({
      tcSec: Math.round(first.sec * 1000) / 1000,
      ...(endSec !== undefined ? { endSec: Math.round(endSec * 1000) / 1000 } : {}),
      text,
      confidence,
      rawMatch,
    });
  }

  return items;
}
