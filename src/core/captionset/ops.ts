// spec: FEATURES §2.9, MCP_INTEGRATION §6.1, §9
import { interpolateWords } from '../captions/interpolate-words';
import type { FrameRate } from '../time/framerate';
import { secondsToTicks, ticksToSeconds } from '../time/ticks';
import type { CaptionFormat, TranscriptWord } from '../transcript/schema';
import { segmentCaptions } from '../transcript/segment';
import { deepClone } from '../util/deep-equal';
import type { IdFactory } from '../util/ids';
import { err, ok, type Result } from '../util/result';
import {
  createSegmentId,
  MAX_CAPTION_HISTORY,
  type CaptionHistoryEntry,
  type CaptionSet,
  type CaptionSetSegment,
  type SegmentStyle,
} from './model';

export type CaptionOp =
  | { op: 'set_text'; segmentId: string; text: string }
  | { op: 'set_timing'; segmentId: string; start?: number; end?: number }
  | {
      op: 'insert';
      start: number;
      end: number;
      text: string;
      afterSegmentId?: string;
      id?: string;
      speaker?: string;
    }
  | { op: 'delete'; segmentId: string }
  | {
      op: 'split';
      segmentId: string;
      atSec?: number;
      atWordIndex?: number;
      atCharIndex?: number;
    }
  | { op: 'merge'; segmentIds: string[] }
  | {
      op: 'replace';
      find: string;
      replace: string;
      regex?: boolean;
      caseSensitive?: boolean;
      wholeWord?: boolean;
      segmentIds?: string[];
    }
  | { op: 'shift'; deltaSec: number; fromSec?: number; toSec?: number }
  | { op: 'set_speaker'; segmentIds: string[]; speaker: string | null }
  | { op: 'set_style'; segmentIds: string[]; style: Partial<SegmentStyle> | null }
  | { op: 'reflow'; format: CaptionFormat; segmentIds?: string[] };

export interface CaptionOpError {
  code: 'INVALID_OP' | 'NOT_FOUND' | 'OVERLAP' | 'OUT_OF_RANGE';
  opIndex: number;
  message: string;
}

export interface ApplyOpsContext {
  frameRate: FrameRate;
  sequenceDurationSec: number;
  strictTiming?: boolean;
  by?: string;
  nowIso?: string;
  idFactory?: IdFactory;
  summary?: string;
}

export interface ApplyOpsSuccess {
  set: CaptionSet;
  changed: Set<string>;
  warnings: string[];
}

function snapSec(sec: number, frameRate: FrameRate): number {
  const clamped = Math.max(0, sec);
  return ticksToSeconds(secondsToTicks(clamped, frameRate, 'nearest'));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeLettersAndDigits(word: string, locale: string): string {
  return word
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLocaleLowerCase(locale);
}

function splitWhitespaceTokens(text: string): string[] {
  return text
    .replace(/\r?\n/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

/**
 * Updates `segment.words` after a text edit:
 * - If old and new text differ only in case or punctuation (same normalized token sequence),
 *   exact word timings are preserved (MCP_INTEGRATION §6.1).
 * - Otherwise word timings are redistributed proportionally to character counts.
 */
function updateSegmentWordsForText(
  seg: CaptionSetSegment,
  newText: string,
  language: string,
): TranscriptWord[] {
  const newTokens = splitWhitespaceTokens(newText);
  if (newTokens.length === 0) return [];

  if (seg.words && seg.words.length === newTokens.length) {
    const allMatch = seg.words.every(
      (w, idx) =>
        normalizeLettersAndDigits(w.text, language) ===
        normalizeLettersAndDigits(newTokens[idx]!, language),
    );
    if (allMatch) {
      return seg.words.map((w, idx) => ({
        ...w,
        text: newTokens[idx]!,
      }));
    }
  }

  return interpolateWords(newText, seg.start, seg.end, { language });
}

function retimeWordsProportionally(
  words: readonly TranscriptWord[],
  oldStart: number,
  oldEnd: number,
  newStart: number,
  newEnd: number,
): TranscriptWord[] {
  if (words.length === 0) return [];
  const oldDur = oldEnd - oldStart;
  const newDur = Math.max(0, newEnd - newStart);
  if (oldDur <= 0) {
    return interpolateWords(words.map((w) => w.text).join(' '), newStart, newEnd);
  }
  return words.map((w) => {
    const rs = Math.max(0, Math.min(1, (w.start - oldStart) / oldDur));
    const re = Math.max(rs, Math.min(1, (w.end - oldStart) / oldDur));
    return {
      ...w,
      start: Math.round((newStart + rs * newDur) * 1000) / 1000,
      end: Math.round((newStart + re * newDur) * 1000) / 1000,
    };
  });
}

function findSegIdx(segments: readonly CaptionSetSegment[], id: string): number {
  return segments.findIndex((s) => s.id === id);
}

export function applyOps(
  set: CaptionSet,
  ops: readonly CaptionOp[],
  ctx: ApplyOpsContext,
): Result<ApplyOpsSuccess, CaptionOpError> {
  const { frameRate, sequenceDurationSec } = ctx;
  const maxDur = Math.max(0, sequenceDurationSec);
  const frameSec = 1 / frameRate.fps;

  const beforeSegments = deepClone(set.segments);
  let segments = deepClone(set.segments);
  const changed = new Set<string>();
  const warnings: string[] = [];

  for (let opIndex = 0; opIndex < ops.length; opIndex++) {
    const op = ops[opIndex]!;

    switch (op.op) {
      case 'set_text': {
        const idx = findSegIdx(segments, op.segmentId);
        if (idx === -1) {
          return err({
            code: 'NOT_FOUND',
            opIndex,
            message: `Segment "${op.segmentId}" not found`,
          });
        }
        const seg = segments[idx]!;
        if (seg.text !== op.text) {
          const updatedWords = updateSegmentWordsForText(seg, op.text, set.language);
          seg.text = op.text;
          if (seg.words !== undefined || updatedWords.length > 0) {
            seg.words = updatedWords;
          }
          changed.add(seg.id);
        }
        break;
      }

      case 'set_timing': {
        const idx = findSegIdx(segments, op.segmentId);
        if (idx === -1) {
          return err({
            code: 'NOT_FOUND',
            opIndex,
            message: `Segment "${op.segmentId}" not found`,
          });
        }
        const seg = segments[idx]!;
        const nextStart = op.start !== undefined ? snapSec(op.start, frameRate) : seg.start;
        const nextEnd = op.end !== undefined ? snapSec(op.end, frameRate) : seg.end;
        if (!Number.isFinite(nextStart) || !Number.isFinite(nextEnd)) {
          return err({
            code: 'INVALID_OP',
            opIndex,
            message: 'set_timing start/end must be finite numbers',
          });
        }
        if (nextStart < 0 || nextEnd <= nextStart) {
          return err({
            code: 'OUT_OF_RANGE',
            opIndex,
            message: `Invalid timing [${nextStart}, ${nextEnd}] for segment "${seg.id}"`,
          });
        }
        if (maxDur > 0 && nextStart >= maxDur) {
          return err({
            code: 'OUT_OF_RANGE',
            opIndex,
            message: `Segment start ${nextStart}s exceeds sequence duration ${maxDur}s`,
          });
        }
        const clampedEnd = maxDur > 0 && nextEnd > maxDur ? snapSec(maxDur, frameRate) : nextEnd;
        if (clampedEnd !== nextEnd) {
          warnings.push(`Clamped segment "${seg.id}" end to sequence duration (${clampedEnd}s)`);
        }
        if (clampedEnd <= nextStart) {
          return err({
            code: 'OUT_OF_RANGE',
            opIndex,
            message: `Clamped end (${clampedEnd}) <= start (${nextStart})`,
          });
        }
        if (seg.words && seg.words.length > 0) {
          seg.words = retimeWordsProportionally(seg.words, seg.start, seg.end, nextStart, clampedEnd);
        }
        seg.start = nextStart;
        seg.end = clampedEnd;
        changed.add(seg.id);
        break;
      }

      case 'insert': {
        if (!Number.isFinite(op.start) || !Number.isFinite(op.end)) {
          return err({
            code: 'INVALID_OP',
            opIndex,
            message: 'insert start/end must be finite numbers',
          });
        }
        const snappedStart = snapSec(op.start, frameRate);
        const rawEnd = snapSec(op.end, frameRate);
        const clampedEnd = maxDur > 0 && rawEnd > maxDur ? snapSec(maxDur, frameRate) : rawEnd;
        if (clampedEnd <= snappedStart) {
          return err({
            code: 'OUT_OF_RANGE',
            opIndex,
            message: `insert end (${clampedEnd}) must be greater than start (${snappedStart})`,
          });
        }
        const newId = op.id ?? createSegmentId(ctx.idFactory);
        if (findSegIdx(segments, newId) !== -1) {
          return err({
            code: 'INVALID_OP',
            opIndex,
            message: `Segment ID "${newId}" already exists`,
          });
        }
        const newSeg: CaptionSetSegment = {
          id: newId,
          start: snappedStart,
          end: clampedEnd,
          text: op.text,
          words: interpolateWords(op.text, snappedStart, clampedEnd, { language: set.language }),
        };
        if (op.speaker !== undefined) {
          newSeg.speaker = op.speaker;
        }
        if (op.afterSegmentId !== undefined) {
          const afterIdx = findSegIdx(segments, op.afterSegmentId);
          if (afterIdx === -1) {
            return err({
              code: 'NOT_FOUND',
              opIndex,
              message: `afterSegmentId "${op.afterSegmentId}" not found`,
            });
          }
          segments.splice(afterIdx + 1, 0, newSeg);
        } else {
          segments.push(newSeg);
        }
        changed.add(newSeg.id);
        break;
      }

      case 'delete': {
        const idx = findSegIdx(segments, op.segmentId);
        if (idx === -1) {
          return err({
            code: 'NOT_FOUND',
            opIndex,
            message: `Segment "${op.segmentId}" not found`,
          });
        }
        segments.splice(idx, 1);
        changed.add(op.segmentId);
        break;
      }

      case 'split': {
        const idx = findSegIdx(segments, op.segmentId);
        if (idx === -1) {
          return err({
            code: 'NOT_FOUND',
            opIndex,
            message: `Segment "${op.segmentId}" not found`,
          });
        }
        const seg = segments[idx]!;
        const tokens = splitWhitespaceTokens(seg.text);

        let leftText: string;
        let rightText: string;
        let splitSec: number;
        let leftWords: TranscriptWord[] | undefined;
        let rightWords: TranscriptWord[] | undefined;

        if (op.atWordIndex !== undefined) {
          if (
            !Number.isInteger(op.atWordIndex) ||
            op.atWordIndex <= 0 ||
            op.atWordIndex >= tokens.length
          ) {
            return err({
              code: 'INVALID_OP',
              opIndex,
              message: `split atWordIndex (${op.atWordIndex}) out of bounds for ${tokens.length} words`,
            });
          }
          leftText = tokens.slice(0, op.atWordIndex).join(' ');
          rightText = tokens.slice(op.atWordIndex).join(' ');
          if (seg.words && seg.words.length === tokens.length) {
            const splitWord = seg.words[op.atWordIndex]!;
            splitSec = snapSec(splitWord.start, frameRate);
            leftWords = seg.words.slice(0, op.atWordIndex);
            rightWords = seg.words.slice(op.atWordIndex);
          } else {
            const ratio = leftText.length / Math.max(1, leftText.length + rightText.length);
            splitSec = snapSec(seg.start + (seg.end - seg.start) * ratio, frameRate);
          }
        } else if (op.atCharIndex !== undefined) {
          if (
            !Number.isInteger(op.atCharIndex) ||
            op.atCharIndex <= 0 ||
            op.atCharIndex >= seg.text.length
          ) {
            return err({
              code: 'INVALID_OP',
              opIndex,
              message: `split atCharIndex (${op.atCharIndex}) out of bounds`,
            });
          }
          leftText = seg.text.slice(0, op.atCharIndex).trim();
          rightText = seg.text.slice(op.atCharIndex).trim();
          const ratio = op.atCharIndex / seg.text.length;
          splitSec = snapSec(seg.start + (seg.end - seg.start) * ratio, frameRate);
        } else if (op.atSec !== undefined) {
          splitSec = snapSec(op.atSec, frameRate);
          if (splitSec <= seg.start || splitSec >= seg.end) {
            return err({
              code: 'OUT_OF_RANGE',
              opIndex,
              message: `split atSec (${splitSec}) must lie strictly inside (${seg.start}, ${seg.end})`,
            });
          }
          if (seg.words && seg.words.length > 1) {
            const cutIdx = seg.words.findIndex((w) => (w.start + w.end) / 2 >= splitSec);
            const wordCut =
              cutIdx <= 0 ? 1 : cutIdx >= seg.words.length ? seg.words.length - 1 : cutIdx;
            leftWords = seg.words.slice(0, wordCut);
            rightWords = seg.words.slice(wordCut);
            leftText = leftWords.map((w) => w.text).join(' ');
            rightText = rightWords.map((w) => w.text).join(' ');
          } else if (tokens.length > 1) {
            const ratio = (splitSec - seg.start) / (seg.end - seg.start);
            const wordCut = Math.max(1, Math.min(tokens.length - 1, Math.round(tokens.length * ratio)));
            leftText = tokens.slice(0, wordCut).join(' ');
            rightText = tokens.slice(wordCut).join(' ');
          } else {
            leftText = seg.text;
            rightText = seg.text;
          }
        } else {
          // Default split at midpoint
          splitSec = snapSec((seg.start + seg.end) / 2, frameRate);
          if (tokens.length > 1) {
            const mid = Math.ceil(tokens.length / 2);
            leftText = tokens.slice(0, mid).join(' ');
            rightText = tokens.slice(mid).join(' ');
          } else {
            leftText = seg.text;
            rightText = seg.text;
          }
        }

        // Ensure splitSec stays strictly inside (seg.start, seg.end) if clip is >= 2 frames
        if (splitSec <= seg.start) splitSec = snapSec(seg.start + frameSec, frameRate);
        if (splitSec >= seg.end) splitSec = snapSec(seg.end - frameSec, frameRate);
        if (splitSec <= seg.start || splitSec >= seg.end) {
          return err({
            code: 'OUT_OF_RANGE',
            opIndex,
            message: `Segment "${seg.id}" is too short to split into two frame-snapped segments`,
          });
        }

        const secondId = createSegmentId(ctx.idFactory);
        const firstSeg: CaptionSetSegment = {
          ...seg,
          end: splitSec,
          text: leftText,
          words: leftWords ?? interpolateWords(leftText, seg.start, splitSec, { language: set.language }),
        };
        const secondSeg: CaptionSetSegment = {
          id: secondId,
          start: splitSec,
          end: seg.end,
          text: rightText,
          words: rightWords ?? interpolateWords(rightText, splitSec, seg.end, { language: set.language }),
        };
        if (seg.speaker !== undefined) secondSeg.speaker = seg.speaker;
        if (seg.style !== undefined) secondSeg.style = deepClone(seg.style);

        segments.splice(idx, 1, firstSeg, secondSeg);
        changed.add(firstSeg.id);
        changed.add(secondSeg.id);
        break;
      }

      case 'merge': {
        if (op.segmentIds.length < 2) {
          return err({
            code: 'INVALID_OP',
            opIndex,
            message: 'merge requires at least 2 segmentIds',
          });
        }
        const indices: number[] = [];
        for (const id of op.segmentIds) {
          const i = findSegIdx(segments, id);
          if (i === -1) {
            return err({
              code: 'NOT_FOUND',
              opIndex,
              message: `Segment "${id}" not found for merge`,
            });
          }
          indices.push(i);
        }
        indices.sort((a, b) => a - b);
        for (let k = 1; k < indices.length; k++) {
          if (indices[k]! !== indices[k - 1]! + 1) {
            return err({
              code: 'INVALID_OP',
              opIndex,
              message: 'merge segmentIds must be adjacent',
            });
          }
        }

        const firstIdx = indices[0]!;
        const toMerge = indices.map((i) => segments[i]!);
        const first = toMerge[0]!;
        const last = toMerge[toMerge.length - 1]!;
        const mergedText = toMerge.map((s) => s.text.trim()).filter(Boolean).join(' ');
        const allHaveWords = toMerge.every((s) => s.words && s.words.length > 0);
        const mergedWords = allHaveWords
          ? toMerge.flatMap((s) => s.words ?? []).map((w, idx) => ({ ...w, i: idx }))
          : interpolateWords(mergedText, first.start, last.end, { language: set.language });

        const merged: CaptionSetSegment = {
          ...first,
          end: last.end,
          text: mergedText,
          words: mergedWords,
        };
        segments.splice(firstIdx, toMerge.length, merged);
        for (const s of toMerge) changed.add(s.id);
        break;
      }

      case 'replace': {
        if (op.find.length === 0) {
          return err({
            code: 'INVALID_OP',
            opIndex,
            message: 'replace.find must be non-empty',
          });
        }
        let re: RegExp;
        try {
          const flags = op.caseSensitive ? 'gu' : 'gui';
          const source = op.regex
            ? op.find
            : op.wholeWord
              ? `(?<!\\p{L})${escapeRegExp(op.find)}(?!\\p{L})`
              : escapeRegExp(op.find);
          re = new RegExp(source, flags);
        } catch (e) {
          return err({
            code: 'INVALID_OP',
            opIndex,
            message: `Invalid replace pattern: ${e instanceof Error ? e.message : String(e)}`,
          });
        }

        const scope = op.segmentIds ? new Set(op.segmentIds) : null;
        if (scope) {
          for (const id of scope) {
            if (findSegIdx(segments, id) === -1) {
              return err({
                code: 'NOT_FOUND',
                opIndex,
                message: `Segment "${id}" not found for replace`,
              });
            }
          }
        }

        for (const seg of segments) {
          if (scope && !scope.has(seg.id)) continue;
          re.lastIndex = 0;
          const nextText = seg.text.replace(re, op.replace);
          if (nextText !== seg.text) {
            seg.words = updateSegmentWordsForText(seg, nextText, set.language);
            seg.text = nextText;
            changed.add(seg.id);
          }
        }
        break;
      }

      case 'shift': {
        if (!Number.isFinite(op.deltaSec)) {
          return err({
            code: 'INVALID_OP',
            opIndex,
            message: 'shift.deltaSec must be finite',
          });
        }
        for (const seg of segments) {
          if (op.fromSec !== undefined && seg.end <= op.fromSec) continue;
          if (op.toSec !== undefined && seg.start >= op.toSec) continue;
          const rawStart = seg.start + op.deltaSec;
          const rawEnd = seg.end + op.deltaSec;
          if (rawStart < 0 && ctx.strictTiming) {
            return err({
              code: 'OUT_OF_RANGE',
              opIndex,
              message: `shift moves segment "${seg.id}" before 0s`,
            });
          }
          const nextStart = snapSec(Math.max(0, rawStart), frameRate);
          const shiftedEnd = snapSec(Math.max(nextStart + frameSec, rawEnd), frameRate);
          const nextEnd =
            maxDur > 0 && shiftedEnd > maxDur ? snapSec(maxDur, frameRate) : shiftedEnd;
          if (nextEnd <= nextStart) {
            return err({
              code: 'OUT_OF_RANGE',
              opIndex,
              message: `shift collapsed segment "${seg.id}" outside sequence bounds`,
            });
          }
          if (seg.words && seg.words.length > 0) {
            seg.words = retimeWordsProportionally(seg.words, seg.start, seg.end, nextStart, nextEnd);
          }
          seg.start = nextStart;
          seg.end = nextEnd;
          changed.add(seg.id);
        }
        break;
      }

      case 'set_speaker': {
        for (const id of op.segmentIds) {
          const idx = findSegIdx(segments, id);
          if (idx === -1) {
            return err({
              code: 'NOT_FOUND',
              opIndex,
              message: `Segment "${id}" not found for set_speaker`,
            });
          }
          const seg = segments[idx]!;
          if (op.speaker === null) {
            if (seg.speaker !== undefined) {
              delete seg.speaker;
              changed.add(seg.id);
            }
          } else if (seg.speaker !== op.speaker) {
            seg.speaker = op.speaker;
            changed.add(seg.id);
          }
        }
        break;
      }

      case 'set_style': {
        for (const id of op.segmentIds) {
          const idx = findSegIdx(segments, id);
          if (idx === -1) {
            return err({
              code: 'NOT_FOUND',
              opIndex,
              message: `Segment "${id}" not found for set_style`,
            });
          }
          const seg = segments[idx]!;
          if (op.style === null) {
            if (seg.style !== undefined) {
              delete seg.style;
              changed.add(seg.id);
            }
          } else {
            seg.style = { ...(seg.style ?? {}), ...op.style };
            changed.add(seg.id);
          }
        }
        break;
      }

      case 'reflow': {
        const targetSet = op.segmentIds ? new Set(op.segmentIds) : null;
        if (targetSet) {
          for (const id of targetSet) {
            if (findSegIdx(segments, id) === -1) {
              return err({
                code: 'NOT_FOUND',
                opIndex,
                message: `Segment "${id}" not found for reflow`,
              });
            }
          }
        }

        const toReflow = targetSet
          ? segments.filter((s) => targetSet.has(s.id))
          : segments;
        const untouched = targetSet
          ? segments.filter((s) => !targetSet.has(s.id))
          : [];

        const flatWords: TranscriptWord[] = [];
        for (const seg of toReflow) {
          changed.add(seg.id);
          const segWords =
            seg.words && seg.words.length > 0
              ? seg.words
              : interpolateWords(seg.text, seg.start, seg.end, { language: set.language });
          for (const w of segWords) {
            flatWords.push({ ...w, i: flatWords.length });
          }
        }

        const fmt: CaptionFormat = { ...op.format, language: op.format.language ?? set.language };
        const reflowedCaps = segmentCaptions(flatWords, fmt, [], frameRate);
        const newSegments: CaptionSetSegment[] = reflowedCaps.map((cap) => {
          const id = createSegmentId(ctx.idFactory);
          changed.add(id);
          const segWords = flatWords
            .slice(cap.firstWord, cap.lastWord + 1)
            .map((w, idx) => ({ ...w, i: idx }));
          return {
            id,
            start: cap.start,
            end: cap.end,
            text: cap.lines.join('\n'),
            words: segWords,
          };
        });

        segments = [...untouched, ...newSegments];
        break;
      }
    }
  }

  // Final normalization: frame-snap all segments, sort by start, resolve or reject overlaps
  const indexed = segments.map((seg, origIdx) => ({
    origIdx,
    seg: {
      ...seg,
      start: snapSec(seg.start, frameRate),
      end: snapSec(seg.end, frameRate),
    },
  }));
  indexed.sort((a, b) => (a.seg.start !== b.seg.start ? a.seg.start - b.seg.start : a.origIdx - b.origIdx));
  segments = indexed.map((item) => item.seg);

  for (let i = 0; i < segments.length - 1; i++) {
    const prev = segments[i]!;
    const next = segments[i + 1]!;
    if (prev.end > next.start) {
      if (ctx.strictTiming) {
        return err({
          code: 'OVERLAP',
          opIndex: ops.length - 1,
          message: `Segment "${prev.id}" (${prev.end}s) overlaps "${next.id}" (${next.start}s)`,
        });
      }
      warnings.push(
        `Trimmed overlap: segment "${prev.id}" end reduced from ${prev.end}s to ${next.start}s`,
      );
      if (next.start <= prev.start) {
        return err({
          code: 'OVERLAP',
          opIndex: ops.length - 1,
          message: `Cannot trim overlap: "${next.id}" starts at or before "${prev.id}" (${prev.start}s)`,
        });
      }
      if (prev.words && prev.words.length > 0) {
        prev.words = retimeWordsProportionally(prev.words, prev.start, prev.end, prev.start, next.start);
      }
      prev.end = next.start;
      changed.add(prev.id);
    }
  }

  const nextRevision = set.revision + 1;
  const nowIso = ctx.nowIso ?? set.updatedAt;
  const historyEntry: CaptionHistoryEntry = {
    revision: nextRevision,
    at: nowIso,
    by: ctx.by ?? 'user',
    summary: ctx.summary ?? `Applied ${ops.length} op(s)`,
    ops: deepClone([...ops]),
    changedSegmentIds: [...changed],
    beforeSegments,
  };
  const nextHistory = [...set.history, historyEntry].slice(-MAX_CAPTION_HISTORY);

  const nextSet: CaptionSet = {
    ...set,
    updatedAt: nowIso,
    segments,
    revision: nextRevision,
    history: nextHistory,
  };

  return ok({ set: nextSet, changed, warnings });
}

/** Returns segment IDs modified since `expectedRevision` (for MCP REVISION_CONFLICT). */
export function getChangedSegmentsSince(set: CaptionSet, expectedRevision: number): string[] {
  const ids = new Set<string>();
  for (const entry of set.history) {
    if (entry.revision > expectedRevision) {
      for (const id of entry.changedSegmentIds) {
        ids.add(id);
      }
    }
  }
  return [...ids];
}
