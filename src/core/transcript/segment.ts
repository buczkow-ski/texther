// spec: FEATURES §2.5, LOCALIZATION §3.2
import type { FrameRate } from '../time/framerate';
import { secondsToTicks, ticksToSeconds } from '../time/ticks';
import { applyCaptionTextTransform } from './case';
import { getLanguageRules, type LanguageRules } from './rules/index';
import {
  DEFAULT_CAPTION_FORMAT,
  type CaptionFormat,
  type CaptionSegment,
  type TranscriptWord,
} from './schema';

const HANGING_WORD_MAX_GAP_SEC = 0.3;

function deduplicateCuts(cuts: readonly number[], epsSec: number): number[] {
  if (cuts.length === 0) return [];
  const sorted = [...cuts].filter((c) => Number.isFinite(c)).sort((a, b) => a - b);
  const out: number[] = [];
  for (const c of sorted) {
    const prev = out[out.length - 1];
    if (prev === undefined || c - prev > epsSec) {
      out.push(c);
    }
  }
  return out;
}

function joinTokens(tokens: readonly string[], joiner: string): string {
  return tokens.join(joiner);
}

/**
 * Balanced line wrapping for caption tokens (1 or 2 lines).
 * Returns null if the tokens cannot fit within maxLines × maxCharsPerLine.
 */
export function wrapCaptionTokens(
  tokens: readonly string[],
  maxCharsPerLine: number,
  maxLines: 1 | 2,
  rules: LanguageRules,
): string[] | null {
  if (tokens.length === 0) return [''];

  if (rules.splitByChars) {
    const full = tokens.join('');
    const chars = Array.from(full);
    if (chars.length <= maxCharsPerLine) return [full];
    if (maxLines === 1) return null;
    if (chars.length > maxCharsPerLine * 2) return null;

    let bestIdx = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let i = 1; i < chars.length; i++) {
      const len1 = i;
      const len2 = chars.length - i;
      if (len1 > maxCharsPerLine || len2 > maxCharsPerLine) continue;
      const prevChar = chars[i - 1] ?? '';
      const nextChar = chars[i] ?? '';
      const forbidden = rules.shouldKeepTogether(prevChar, nextChar);
      const preferred = rules.preferBreakAfter(prevChar, nextChar);
      const maxLen = Math.max(len1, len2);
      const score = maxLen + (forbidden ? 1000 : 0) - (preferred ? 1.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) return null;
    return [chars.slice(0, bestIdx).join(''), chars.slice(bestIdx).join('')];
  }

  const single = joinTokens(tokens, rules.wordJoiner);
  if (single.length <= maxCharsPerLine) {
    return [single];
  }
  if (maxLines === 1) {
    return null;
  }
  if (tokens.length < 2) {
    return null;
  }

  // Try every possible split point k in [1, tokens.length - 1]
  let bestSplit = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestAllowedSplit = -1;
  let bestAllowedScore = Number.POSITIVE_INFINITY;

  for (let k = 1; k < tokens.length; k++) {
    const line1 = joinTokens(tokens.slice(0, k), rules.wordJoiner);
    const line2 = joinTokens(tokens.slice(k), rules.wordJoiner);
    if (line1.length > maxCharsPerLine || line2.length > maxCharsPerLine) {
      continue;
    }
    const prevTok = tokens[k - 1] ?? '';
    const nextTok = tokens[k] ?? '';
    const keepTogether = rules.shouldKeepTogether(prevTok, nextTok);
    const preferred = rules.preferBreakAfter(prevTok, nextTok);

    // Primary metric: minimize longest line; small preference for comma/conjunction break
    const maxLen = Math.max(line1.length, line2.length);
    const diff = Math.abs(line1.length - line2.length);
    const score = maxLen * 10 + diff * 0.25 - (preferred ? 12 : 0);

    if (!keepTogether && score < bestAllowedScore) {
      bestAllowedScore = score;
      bestAllowedSplit = k;
    }
    if (score < bestScore) {
      bestScore = score;
      bestSplit = k;
    }
  }

  if (bestAllowedSplit !== -1) {
    return [
      joinTokens(tokens.slice(0, bestAllowedSplit), rules.wordJoiner),
      joinTokens(tokens.slice(bestAllowedSplit), rules.wordJoiner),
    ];
  }
  // If every fitting split would leave a forbidden ending word (e.g. a Polish sierotka),
  // reject the candidate so the greedy segmenter can break cleanly earlier when possible.
  if (bestSplit !== -1 && tokens.length === 2) {
    // Only 2 tokens that cannot fit on 1 line; keep bestSplit as last resort
    return [
      joinTokens(tokens.slice(0, bestSplit), rules.wordJoiner),
      joinTokens(tokens.slice(bestSplit), rules.wordJoiner),
    ];
  }
  return null;
}

function hasCutBetween(
  prev: TranscriptWord,
  next: TranscriptWord,
  cuts: readonly number[],
  epsSec: number,
): boolean {
  const wordDur = next.end - next.start;
  for (const c of cuts) {
    if (c > prev.end - epsSec && c <= next.start + epsSec) {
      return true;
    }
    if (wordDur > 0 && c > next.start && c < next.end && next.end - c >= 0.5 * wordDur) {
      return true;
    }
  }
  return false;
}

function findNextCutAfter(
  timeSec: number,
  maxSec: number,
  cuts: readonly number[],
): number | null {
  for (const c of cuts) {
    if (c > timeSec && c < maxSec) {
      return c;
    }
  }
  return null;
}

interface RawGroup {
  startIdx: number;
  endIdx: number; // inclusive index into words
}

export function segmentCaptions(
  words: readonly TranscriptWord[],
  opts: Partial<CaptionFormat>,
  cuts: readonly number[],
  frameRate: FrameRate,
): CaptionSegment[] {
  if (words.length === 0) return [];

  const cfg: CaptionFormat = { ...DEFAULT_CAPTION_FORMAT, ...opts };
  const rules = getLanguageRules(cfg.language);
  const epsSec = 1 / frameRate.fps;
  const dedupCuts = cfg.cutAware ? deduplicateCuts(cuts, epsSec) : [];
  const gapSplitSec = cfg.gapSplitMs / 1000;

  const groups: RawGroup[] = [];
  let startIdx = 0;

  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1]!;
    const curr = words[i]!;
    const first = words[startIdx]!;
    const currentCount = i - startIdx;

    let shouldSplit = false;

    // Rule 1: maxWordsPerCaption or maxCharsPerLine × maxLines under balanced wrapping
    if (cfg.maxWordsPerCaption > 0 && currentCount >= cfg.maxWordsPerCaption) {
      shouldSplit = true;
    } else {
      const candidateTokens = words.slice(startIdx, i + 1).map((w) => w.text);
      const wrapped = wrapCaptionTokens(candidateTokens, cfg.maxCharsPerLine, cfg.maxLines, rules);
      if (wrapped === null) {
        shouldSplit = true;
      }
    }

    // Rule 2: duration exceeds maxDurationSec
    if (!shouldSplit && curr.end - first.start > cfg.maxDurationSec) {
      shouldSplit = true;
    }

    // Rule 3: gap between prev.end and curr.start >= gapSplitMs
    if (!shouldSplit && curr.start - prev.end >= gapSplitSec) {
      shouldSplit = true;
    }

    // Rule 4: cut-aware splitting
    if (!shouldSplit && cfg.cutAware && hasCutBetween(prev, curr, dedupCuts, epsSec)) {
      shouldSplit = true;
    }

    // Rule 5: sentence end punctuation (excluding language abbreviations) when >= 3 words
    if (!shouldSplit && currentCount >= 3 && rules.isSentenceEnd(prev.text)) {
      shouldSplit = true;
    }

    if (shouldSplit) {
      groups.push({ startIdx, endIdx: i - 1 });
      startIdx = i;
    }
  }
  groups.push({ startIdx, endIdx: words.length - 1 });

  // Post-pass: avoid ending a caption with a hanging single-letter word (sierotka) or
  // splitting a tightly-bound pair (abbreviation / number+unit) across caption boundaries
  // when timing allows (gap < 300 ms) and no cut separates them (LOCALIZATION §3.2).
  for (let g = 0; g < groups.length - 1; g++) {
    const currGroup = groups[g]!;
    const nextGroup = groups[g + 1]!;
    if (currGroup.endIdx - currGroup.startIdx < 1) continue; // keep at least 1 word in currGroup

    const lastWord = words[currGroup.endIdx]!;
    const nextWord = words[nextGroup.startIdx]!;
    const gap = nextWord.start - lastWord.end;

    const needsMove =
      rules.isNoBreakEndingWord(lastWord.text) ||
      rules.shouldKeepTogether(lastWord.text, nextWord.text);

    if (
      needsMove &&
      gap < HANGING_WORD_MAX_GAP_SEC &&
      (!cfg.cutAware || !hasCutBetween(lastWord, nextWord, dedupCuts, epsSec))
    ) {
      // Check if moving lastWord to nextGroup respects maxWords/maxDuration/wrapping
      const nextCount = nextGroup.endIdx - nextGroup.startIdx + 2;
      const nextLast = words[nextGroup.endIdx]!;
      const fitsCount = cfg.maxWordsPerCaption === 0 || nextCount <= cfg.maxWordsPerCaption;
      const fitsDur = nextLast.end - lastWord.start <= cfg.maxDurationSec;
      const nextTokens = words.slice(currGroup.endIdx, nextGroup.endIdx + 1).map((w) => w.text);
      const fitsWrap =
        wrapCaptionTokens(nextTokens, cfg.maxCharsPerLine, cfg.maxLines, rules) !== null;

      if (fitsCount && fitsDur && fitsWrap) {
        currGroup.endIdx -= 1;
        nextGroup.startIdx -= 1;
      } else if (cfg.maxWordsPerCaption === 0 || cfg.maxWordsPerCaption > 1) {
        // Move the hanging word into nextGroup and split nextGroup if needed so no sierotka hangs
        currGroup.endIdx -= 1;
        nextGroup.startIdx -= 1;
        // If nextGroup now overflows, split its tail into a new group
        let splitAt = nextGroup.endIdx;
        while (splitAt > nextGroup.startIdx) {
          const toks = words.slice(nextGroup.startIdx, splitAt + 1).map((w) => w.text);
          const durOk = words[splitAt]!.end - words[nextGroup.startIdx]!.start <= cfg.maxDurationSec;
          const cntOk =
            cfg.maxWordsPerCaption === 0 ||
            splitAt - nextGroup.startIdx + 1 <= cfg.maxWordsPerCaption;
          if (
            durOk &&
            cntOk &&
            wrapCaptionTokens(toks, cfg.maxCharsPerLine, cfg.maxLines, rules) !== null
          ) {
            break;
          }
          splitAt -= 1;
        }
        if (splitAt < nextGroup.endIdx) {
          const tailEnd = nextGroup.endIdx;
          nextGroup.endIdx = splitAt;
          groups.splice(g + 2, 0, { startIdx: splitAt + 1, endIdx: tailEnd });
        }
      }
    }
  }

  // Compute frame-snapped, non-overlapping timings and wrapped lines
  const tpf = frameRate.ticksPerFrame;
  const minDurTicks = secondsToTicks(cfg.minDurationSec, frameRate, 'nearest');

  const rawStarts: bigint[] = groups.map((g) => {
    const first = words[g.startIdx]!;
    return secondsToTicks(first.start, frameRate, 'nearest');
  });

  // Ensure monotonic non-decreasing starts
  for (let i = 1; i < rawStarts.length; i++) {
    const prevStart = rawStarts[i - 1]!;
    const currStart = rawStarts[i]!;
    if (currStart < prevStart) {
      rawStarts[i] = prevStart;
    }
  }

  const captions: CaptionSegment[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    const first = words[g.startIdx]!;
    const last = words[g.endIdx]!;
    let startTicks = rawStarts[i]!;

    // Prevent overlap with previous caption's end
    if (i > 0) {
      const prevCap = captions[i - 1]!;
      const prevEndTicks = secondsToTicks(prevCap.end, frameRate, 'nearest');
      if (startTicks < prevEndTicks) {
        startTicks = prevEndTicks;
      }
    }

    const lastEndTicks = secondsToTicks(last.end, frameRate, 'nearest');
    const desiredEnd = lastEndTicks > startTicks + minDurTicks ? lastEndTicks : startTicks + minDurTicks;
    let endTicks = desiredEnd;

    // Clip to next cut if cut-aware
    if (cfg.cutAware) {
      const nextCut = findNextCutAfter(last.end - epsSec * 0.5, ticksToSeconds(endTicks), dedupCuts);
      if (nextCut !== null) {
        const cutTicks = secondsToTicks(nextCut, frameRate, 'nearest');
        if (cutTicks > startTicks && cutTicks < endTicks) {
          endTicks = cutTicks;
        }
      }
    }

    // Clip to next caption start (prefer leaving 1-frame gap if it doesn't cut into speech)
    if (i < groups.length - 1) {
      const nextStartTicks = rawStarts[i + 1]!;
      const oneFrameBeforeNext = nextStartTicks - tpf;
      if (endTicks > oneFrameBeforeNext) {
        if (oneFrameBeforeNext >= lastEndTicks && oneFrameBeforeNext > startTicks) {
          endTicks = oneFrameBeforeNext;
        } else if (nextStartTicks > startTicks) {
          endTicks = nextStartTicks < endTicks ? nextStartTicks : endTicks;
        } else {
          endTicks = startTicks;
        }
      }
    }

    if (endTicks < startTicks) {
      endTicks = startTicks;
    }

    const tokens = words.slice(g.startIdx, g.endIdx + 1).map((w) => w.text);
    let lines = wrapCaptionTokens(tokens, cfg.maxCharsPerLine, cfg.maxLines, rules);
    if (!lines) {
      // Fallback for single overly long token
      lines = [joinTokens(tokens, rules.wordJoiner)];
    }

    const transformedLines = applyCaptionTextTransform(lines, {
      caseMode: cfg.caseMode,
      removeTrailingPunctuation: cfg.removeTrailingPunctuation,
      ...(cfg.language !== undefined ? { language: cfg.language } : {}),
    });

    captions.push({
      i,
      start: ticksToSeconds(startTicks),
      end: ticksToSeconds(endTicks),
      lines: transformedLines,
      firstWord: first.i,
      lastWord: last.i,
    });
  }

  return captions;
}
