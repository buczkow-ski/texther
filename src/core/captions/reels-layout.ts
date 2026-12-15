// spec: FEATURES §1.2, §1.4.1, LOCALIZATION §3.2
import type { FrameRate } from '../time/framerate';
import { secondsToTicks, ticksToSeconds } from '../time/ticks';
import { transformCase } from '../transcript/case';
import { getLanguageRules, type LanguageRules } from '../transcript/rules/index';

export interface WordStyle {
  color?: string;
  backgroundColor?: string;
  scale?: number;
  uppercase?: boolean;
}

export interface EmbedRef {
  kind: 'image' | 'gif' | 'video';
  path: string;
  libraryItemId?: string;
  placement: 'above' | 'below' | 'replace' | 'background';
  scale: number;
}

export interface CaptionWord {
  id: number;
  text: string;
  start: number;
  end: number;
  keyword: boolean;
  emoji?: string;
  embed?: EmbedRef;
  hidden?: boolean;
  style?: Partial<WordStyle>;
}

export interface ReelsLayoutOptions {
  maxWordsPerCard: number;
  maxCharsPerLine: number;
  maxLines: 1 | 2 | 3;
  breakOnPunctuation: boolean;
  breakOnPauseMs: number;
  minCardMs: number;
  holdLastWordMs: number;
  highlightMode: 'active-word' | 'keywords' | 'both' | 'none';
  uppercase: boolean;
  language?: string;
}

export const DEFAULT_REELS_LAYOUT_OPTIONS: Readonly<ReelsLayoutOptions> = {
  maxWordsPerCard: 3,
  maxCharsPerLine: 16,
  maxLines: 2,
  breakOnPunctuation: true,
  breakOnPauseMs: 350,
  minCardMs: 400,
  holdLastWordMs: 150,
  highlightMode: 'both',
  uppercase: false,
};

export interface CardLineWord {
  id: number;
  text: string;
  keyword: boolean;
}

export interface CardLine {
  words: CardLineWord[];
}

export interface CardWordTiming {
  id: number;
  start: number;
  end: number;
}

export interface Card {
  id: number;
  start: number;
  end: number;
  lines: CardLine[];
  wordIds: number[];
  embeds: EmbedRef[];
  wordTimings?: CardWordTiming[];
}

export interface CardState {
  cardId: number;
  start: number;
  end: number;
  activeWordId: number | null;
}

const HANGING_WORD_MAX_GAP_SEC = 0.3;
const BREAK_PUNCT_RE = /[.?!,;…。？！，；]+["'”»’)\]]*$/u;

function lineLen(words: readonly { text: string }[], joiner: string): number {
  if (words.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < words.length; i++) {
    total += words[i]!.text.length;
    if (i > 0) total += joiner.length;
  }
  return total;
}

/**
 * Balanced line wrapping for up to 3 lines, respecting language rules (e.g. Polish sierotki).
 * Returns array of word slices per line, or null if words cannot fit.
 */
function wrapCardWords<T extends { text: string }>(
  words: readonly T[],
  maxCharsPerLine: number,
  maxLines: 1 | 2 | 3,
  rules: LanguageRules,
): T[][] | null {
  if (words.length === 0) return [[]];
  const joiner = rules.wordJoiner;

  // 1 line
  if (lineLen(words, joiner) <= maxCharsPerLine) {
    return [[...words]];
  }
  if (maxLines === 1) {
    return null;
  }

  // 2 lines
  let best2: { lines: T[][]; score: number } | null = null;
  let best2Fallback: { lines: T[][]; score: number } | null = null;
  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i);
    const l2 = words.slice(i);
    const len1 = lineLen(l1, joiner);
    const len2 = lineLen(l2, joiner);
    if (len1 > maxCharsPerLine || len2 > maxCharsPerLine) continue;

    const prev = words[i - 1]!.text;
    const next = words[i]!.text;
    const forbidden = rules.shouldKeepTogether(prev, next);
    const preferred = rules.preferBreakAfter(prev, next);
    const score = Math.max(len1, len2) * 10 + Math.abs(len1 - len2) * 0.25 - (preferred ? 12 : 0);

    if (!forbidden && (!best2 || score < best2.score)) {
      best2 = { lines: [l1, l2], score };
    }
    if (!best2Fallback || score < best2Fallback.score) {
      best2Fallback = { lines: [l1, l2], score };
    }
  }
  if (best2) return best2.lines;

  // 3 lines
  if (maxLines === 3 && words.length >= 3) {
    let best3: { lines: T[][]; score: number } | null = null;
    for (let i = 1; i < words.length - 1; i++) {
      const l1 = words.slice(0, i);
      const len1 = lineLen(l1, joiner);
      if (len1 > maxCharsPerLine) break;
      const forb1 = rules.shouldKeepTogether(words[i - 1]!.text, words[i]!.text);
      if (forb1) continue;

      for (let j = i + 1; j < words.length; j++) {
        const l2 = words.slice(i, j);
        const l3 = words.slice(j);
        const len2 = lineLen(l2, joiner);
        const len3 = lineLen(l3, joiner);
        if (len2 > maxCharsPerLine || len3 > maxCharsPerLine) continue;
        const forb2 = rules.shouldKeepTogether(words[j - 1]!.text, words[j]!.text);
        if (forb2) continue;

        const pref =
          (rules.preferBreakAfter(words[i - 1]!.text, words[i]!.text) ? 1 : 0) +
          (rules.preferBreakAfter(words[j - 1]!.text, words[j]!.text) ? 1 : 0);
        const maxL = Math.max(len1, len2, len3);
        const minL = Math.min(len1, len2, len3);
        const score = maxL * 10 + (maxL - minL) * 0.25 - pref * 10;
        if (!best3 || score < best3.score) {
          best3 = { lines: [l1, l2, l3], score };
        }
      }
    }
    if (best3) return best3.lines;
  }

  if (best2Fallback && words.length === 2) {
    return best2Fallback.lines;
  }
  return null;
}

function shouldBreakAfterWord(word: CaptionWord, rules: LanguageRules): boolean {
  const t = word.text.trim();
  if (!BREAK_PUNCT_RE.test(t)) return false;
  // Do not break on abbreviations (e.g. Polish "np.", "godz.", "m.in.")
  const cleaned = t.replace(/["'”»’)\]]+$/u, '').toLowerCase();
  if (rules.abbreviations.has(cleaned)) return false;
  return true;
}

export function buildCards(
  words: readonly CaptionWord[],
  options: Partial<ReelsLayoutOptions>,
  frameRate: FrameRate,
  language?: string,
): Card[] {
  const opts: ReelsLayoutOptions = { ...DEFAULT_REELS_LAYOUT_OPTIONS, ...options };
  const lang = language ?? opts.language ?? 'en';
  const rules = getLanguageRules(lang);

  const visible = words.filter((w) => !w.hidden);
  if (visible.length === 0) return [];

  const maxWords = Math.max(1, opts.maxWordsPerCard);
  const pauseSec = opts.breakOnPauseMs / 1000;

  const displayText = (w: CaptionWord): string =>
    opts.uppercase ? transformCase(w.text, 'upper', lang) : w.text;

  // Step 1: Greedy grouping
  const groups: CaptionWord[][] = [];
  let current: CaptionWord[] = [visible[0]!];

  for (let i = 1; i < visible.length; i++) {
    const prev = visible[i - 1]!;
    const curr = visible[i]!;
    let startNew = false;

    if (current.length >= maxWords) {
      startNew = true;
    } else if (opts.breakOnPunctuation && shouldBreakAfterWord(prev, rules)) {
      startNew = true;
    } else if (curr.start - prev.end >= pauseSec) {
      startNew = true;
    } else {
      const candidate = [...current, curr].map((w) => ({ text: displayText(w) }));
      if (wrapCardWords(candidate, opts.maxCharsPerLine, opts.maxLines, rules) === null) {
        startNew = true;
      }
    }

    if (startNew) {
      groups.push(current);
      current = [curr];
    } else {
      current.push(curr);
    }
  }
  groups.push(current);

  // Step 2: Avoid hanging single-letter words (Polish sierotki) & split abbreviations/number+unit across card ends
  for (let g = 0; g < groups.length - 1; g++) {
    const curGrp = groups[g]!;
    const nxtGrp = groups[g + 1]!;
    if (curGrp.length < 2) continue;

    const last = curGrp[curGrp.length - 1]!;
    const next = nxtGrp[0]!;
    const gap = next.start - last.end;

    const needsMove =
      rules.isNoBreakEndingWord(last.text) || rules.shouldKeepTogether(last.text, next.text);

    if (needsMove && gap < HANGING_WORD_MAX_GAP_SEC) {
      const movedNext = [last, ...nxtGrp];
      const fitsCount = movedNext.length <= maxWords;
      const fitsWrap =
        wrapCardWords(
          movedNext.map((w) => ({ text: displayText(w) })),
          opts.maxCharsPerLine,
          opts.maxLines,
          rules,
        ) !== null;

      if (fitsCount && fitsWrap) {
        curGrp.pop();
        nxtGrp.unshift(last);
      } else if (maxWords > 1) {
        // Still move the hanging word to the next card and push overflow into a subsequent card
        curGrp.pop();
        nxtGrp.unshift(last);
        const overflow: CaptionWord[] = [];
        while (nxtGrp.length > 1) {
          const okCount = nxtGrp.length <= maxWords;
          const okWrap =
            wrapCardWords(
              nxtGrp.map((w) => ({ text: displayText(w) })),
              opts.maxCharsPerLine,
              opts.maxLines,
              rules,
            ) !== null;
          if (okCount && okWrap) break;
          const popped = nxtGrp.pop()!;
          overflow.unshift(popped);
        }
        if (overflow.length > 0) {
          groups.splice(g + 2, 0, overflow);
        }
      }
    }
  }

  // Step 3: Frame-snapped timing + balanced lines
  const minCardTicks = secondsToTicks(opts.minCardMs / 1000, frameRate, 'nearest');
  const holdTicks = secondsToTicks(opts.holdLastWordMs / 1000, frameRate, 'nearest');

  const rawStarts = groups.map((grp) => secondsToTicks(grp[0]!.start, frameRate, 'nearest'));
  for (let i = 1; i < rawStarts.length; i++) {
    if (rawStarts[i]! < rawStarts[i - 1]!) {
      rawStarts[i] = rawStarts[i - 1]!;
    }
  }

  const cards: Card[] = [];
  for (let i = 0; i < groups.length; i++) {
    const grp = groups[i]!;
    const last = grp[grp.length - 1]!;
    let startTicks = rawStarts[i]!;

    if (i > 0) {
      const prevEndTicks = secondsToTicks(cards[i - 1]!.end, frameRate, 'nearest');
      if (startTicks < prevEndTicks) {
        startTicks = prevEndTicks;
      }
    }

    const lastEndTicks = secondsToTicks(last.end, frameRate, 'nearest');
    const heldEnd = lastEndTicks + holdTicks;
    const minEnd = startTicks + minCardTicks;
    let endTicks = heldEnd > minEnd ? heldEnd : minEnd;

    if (i < groups.length - 1) {
      const nextStartTicks = rawStarts[i + 1]!;
      if (endTicks > nextStartTicks) {
        endTicks = nextStartTicks;
      }
    }

    if (endTicks < startTicks) {
      endTicks = startTicks;
    }

    const prepared: CardLineWord[] = grp.map((w) => ({
      id: w.id,
      text: displayText(w),
      keyword: w.keyword,
    }));

    const wrapped = wrapCardWords(prepared, opts.maxCharsPerLine, opts.maxLines, rules) ?? [
      prepared,
    ];
    const lines: CardLine[] = wrapped.map((lineWords) => ({ words: lineWords }));
    const embeds: EmbedRef[] = [];
    for (const w of grp) {
      if (w.embed) embeds.push({ ...w.embed });
    }

    const cardStartSec = ticksToSeconds(startTicks);
    const cardEndSec = ticksToSeconds(endTicks);

    // Per-word frame-snapped timings clamped to [cardStartSec, cardEndSec]
    const wordTimings: CardWordTiming[] = grp.map((w) => {
      const ws = ticksToSeconds(secondsToTicks(w.start, frameRate, 'nearest'));
      const we = ticksToSeconds(secondsToTicks(w.end, frameRate, 'nearest'));
      const clampedStart = Math.max(cardStartSec, Math.min(cardEndSec, ws));
      const clampedEnd = Math.max(clampedStart, Math.min(cardEndSec, we));
      return { id: w.id, start: clampedStart, end: clampedEnd };
    });

    cards.push({
      id: i,
      start: cardStartSec,
      end: cardEndSec,
      lines,
      wordIds: grp.map((w) => w.id),
      embeds,
      wordTimings,
    });
  }

  return cards;
}

/**
 * Produces one CardState per visible word across all cards, contiguous within each card's [start, end].
 */
export function cardStates(cards: readonly Card[]): CardState[] {
  const states: CardState[] = [];

  for (const card of cards) {
    const flatWords: CardLineWord[] = [];
    for (const line of card.lines) {
      for (const w of line.words) {
        flatWords.push(w);
      }
    }
    if (flatWords.length === 0) {
      states.push({
        cardId: card.id,
        start: card.start,
        end: card.end,
        activeWordId: null,
      });
      continue;
    }

    if (card.wordTimings && card.wordTimings.length === flatWords.length) {
      let cursor = card.start;
      for (let i = 0; i < flatWords.length; i++) {
        const wt = card.wordTimings[i]!;
        const nextWt = card.wordTimings[i + 1];
        const stateStart = i === 0 ? card.start : cursor;
        const stateEnd =
          i === flatWords.length - 1
            ? card.end
            : Math.max(stateStart, Math.min(card.end, nextWt ? nextWt.start : wt.end));
        states.push({
          cardId: card.id,
          start: stateStart,
          end: stateEnd,
          activeWordId: flatWords[i]!.id,
        });
        cursor = stateEnd;
      }
    } else {
      // Fallback when Card was constructed without wordTimings: split proportionally by char count
      const weights = flatWords.map((w) => Math.max(1, w.text.length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      const dur = Math.max(0, card.end - card.start);
      let acc = 0;
      let cursor = card.start;
      for (let i = 0; i < flatWords.length; i++) {
        acc += weights[i]!;
        const stateStart = i === 0 ? card.start : cursor;
        const stateEnd =
          i === flatWords.length - 1 ? card.end : card.start + (dur * acc) / totalWeight;
        states.push({
          cardId: card.id,
          start: stateStart,
          end: Math.max(stateStart, stateEnd),
          activeWordId: flatWords[i]!.id,
        });
        cursor = Math.max(stateStart, stateEnd);
      }
    }
  }

  return states;
}
