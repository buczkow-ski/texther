// spec: FEATURES §3.2, MCP_INTEGRATION §6.1
import type { TranscriptWord } from '../transcript/schema';

export interface InterpolateWordsOptions {
  seg?: number;
  startIndex?: number;
  language?: string;
}

function roundMs(sec: number): number {
  return Math.round(sec * 1000) / 1000;
}

function tokenizeText(text: string, language?: string): string[] {
  const trimmed = text.replace(/\r?\n/g, ' ').trim();
  if (!trimmed) return [];

  const baseLang = (language ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
  if ((baseLang === 'zh' || baseLang === 'ja') && !/\s/.test(trimmed)) {
    // Split CJK text into characters, keeping trailing punctuation attached to previous char
    const chars = Array.from(trimmed);
    const out: string[] = [];
    for (const ch of chars) {
      if (/^[。，、！？；：」』）】.,!?]$/.test(ch) && out.length > 0) {
        out[out.length - 1] = (out[out.length - 1] ?? '') + ch;
      } else {
        out.push(ch);
      }
    }
    return out;
  }

  return trimmed.split(/\s+/).filter((t) => t.length > 0);
}

function charWeight(token: string): number {
  const letters = token.replace(/[\p{P}\p{S}\s]+/gu, '');
  return Math.max(1, letters.length || token.length);
}

/**
 * Distributes [startSec, endSec] across words in `text` proportionally to character count.
 * Guarantees monotonic, non-overlapping timings spanning [startSec, endSec].
 */
export function interpolateWords(
  text: string,
  startSec: number,
  endSec: number,
  opts?: InterpolateWordsOptions,
): TranscriptWord[] {
  const tokens = tokenizeText(text, opts?.language);
  if (tokens.length === 0) return [];

  const start = Math.max(0, startSec);
  const end = Math.max(start, endSec);
  const duration = end - start;
  const seg = opts?.seg ?? 0;
  const startIndex = opts?.startIndex ?? 0;

  const weights = tokens.map(charWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const words: TranscriptWord[] = [];
  let accWeight = 0;
  let prevEnd = start;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const w = weights[i]!;
    const wStart = i === 0 ? start : prevEnd;
    accWeight += w;
    const rawEnd =
      i === tokens.length - 1 ? end : start + (duration * accWeight) / totalWeight;
    const wEnd = i === tokens.length - 1 ? end : Math.max(wStart, Math.min(end, roundMs(rawEnd)));

    words.push({
      i: startIndex + i,
      text: token,
      start: wStart,
      end: wEnd,
      p: 1,
      seg,
    });
    prevEnd = wEnd;
  }

  return words;
}
