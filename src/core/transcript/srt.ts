// spec: FEATURES §2.3, LOCALIZATION §4
import { err, ok, type Result } from '../util/result';

export const UTF8_BOM = '\uFEFF';

export interface SubtitleCueInput {
  start: number;
  end: number;
  lines?: readonly string[];
  text?: string;
}

export interface ParsedSubtitleCue {
  index: number;
  start: number;
  end: number;
  text: string;
  lines: string[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

export function formatSrtTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms)}`;
}

export function formatVttTimestamp(sec: number): string {
  return formatSrtTimestamp(sec).replace(',', '.');
}

export function parseSrtTimestamp(ts: string): Result<number, string> {
  const m = /^(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(ts.trim());
  if (!m) {
    return err(`Invalid SRT timestamp: "${ts}"`);
  }
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const ms = Number(m[4]);
  return ok(h * 3600 + min * 60 + sec + ms / 1000);
}

export function parseVttTimestamp(ts: string): Result<number, string> {
  const trimmed = ts.trim();
  const full = /^(\d{2,}):([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(trimmed);
  if (full) {
    return ok(
      Number(full[1]) * 3600 + Number(full[2]) * 60 + Number(full[3]) + Number(full[4]) / 1000,
    );
  }
  const short = /^([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(trimmed);
  if (short) {
    return ok(Number(short[1]) * 60 + Number(short[2]) + Number(short[3]) / 1000);
  }
  return err(`Invalid VTT timestamp: "${ts}"`);
}

function getCueLines(cue: SubtitleCueInput): string[] {
  if (cue.lines !== undefined) return [...cue.lines];
  if (cue.text !== undefined) return cue.text.split(/\r?\n/);
  return [''];
}

/**
 * Writes UTF-8 SRT with BOM and CRLF line endings (FEATURES §2.3, LOCALIZATION §4).
 */
export function writeSrt(
  cues: readonly SubtitleCueInput[],
  opts?: { bom?: boolean },
): string {
  const bom = opts?.bom ?? true;
  const blocks = cues.map((cue, idx) => {
    const num = String(idx + 1);
    const timeLine = `${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}`;
    const lines = getCueLines(cue);
    return [num, timeLine, ...lines].join('\r\n');
  });
  const body = blocks.length > 0 ? blocks.join('\r\n\r\n') + '\r\n' : '';
  return (bom ? UTF8_BOM : '') + body;
}

export function parseSrt(content: string): Result<ParsedSubtitleCue[], string> {
  const normalized = (content.startsWith(UTF8_BOM) ? content.slice(1) : content)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (normalized.length === 0) {
    return ok([]);
  }

  const rawBlocks = normalized.split(/\n{2,}/);
  const cues: ParsedSubtitleCue[] = [];

  for (let b = 0; b < rawBlocks.length; b++) {
    const blockLines = rawBlocks[b]!.split('\n');
    let lineOffset = 0;

    // Optional cue index line
    let cueIndex = cues.length + 1;
    if (/^\d+$/.test((blockLines[0] ?? '').trim())) {
      cueIndex = Number(blockLines[0]!.trim());
      lineOffset = 1;
    }

    const timeLine = blockLines[lineOffset];
    if (!timeLine) {
      return err(`SRT block ${b + 1} is missing timing line`);
    }
    const timeMatch = /^([^\s]+)\s*-->\s*([^\s]+)/.exec(timeLine.trim());
    if (!timeMatch) {
      return err(`SRT block ${b + 1} has invalid timing line: "${timeLine}"`);
    }
    const startRes = parseSrtTimestamp(timeMatch[1]!);
    if (!startRes.ok) return err(`SRT block ${b + 1}: ${startRes.error}`);
    const endRes = parseSrtTimestamp(timeMatch[2]!);
    if (!endRes.ok) return err(`SRT block ${b + 1}: ${endRes.error}`);
    if (endRes.value < startRes.value) {
      return err(`SRT block ${b + 1}: end time (${endRes.value}) < start time (${startRes.value})`);
    }

    const textLines = blockLines.slice(lineOffset + 1);
    cues.push({
      index: cueIndex,
      start: startRes.value,
      end: endRes.value,
      lines: textLines,
      text: textLines.join('\n'),
    });
  }

  return ok(cues);
}

export function writeVtt(cues: readonly SubtitleCueInput[]): string {
  const blocks = cues.map((cue) => {
    const timeLine = `${formatVttTimestamp(cue.start)} --> ${formatVttTimestamp(cue.end)}`;
    const lines = getCueLines(cue);
    return [timeLine, ...lines].join('\n');
  });
  if (blocks.length === 0) {
    return 'WEBVTT\n';
  }
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`;
}

export function parseVtt(content: string): Result<ParsedSubtitleCue[], string> {
  const normalized = (content.startsWith(UTF8_BOM) ? content.slice(1) : content)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!normalized.startsWith('WEBVTT')) {
    return err('VTT content must start with "WEBVTT" header');
  }

  const rawBlocks = normalized.split(/\n{2,}/);
  const cues: ParsedSubtitleCue[] = [];

  for (let b = 1; b < rawBlocks.length; b++) {
    const blockLines = rawBlocks[b]!.split('\n');
    const firstLine = (blockLines[0] ?? '').trim();
    // Skip NOTE or STYLE or REGION blocks
    if (
      firstLine.startsWith('NOTE') ||
      firstLine.startsWith('STYLE') ||
      firstLine.startsWith('REGION')
    ) {
      continue;
    }

    let timeLineIdx = 0;
    if (!firstLine.includes('-->')) {
      timeLineIdx = 1;
    }
    const timeLine = blockLines[timeLineIdx];
    if (!timeLine || !timeLine.includes('-->')) {
      return err(`VTT block ${b} is missing timing line`);
    }

    const timeMatch = /^([^\s]+)\s*-->\s*([^\s]+)/.exec(timeLine.trim());
    if (!timeMatch) {
      return err(`VTT block ${b} has invalid timing line: "${timeLine}"`);
    }
    const startRes = parseVttTimestamp(timeMatch[1]!);
    if (!startRes.ok) return err(`VTT block ${b}: ${startRes.error}`);
    const endRes = parseVttTimestamp(timeMatch[2]!);
    if (!endRes.ok) return err(`VTT block ${b}: ${endRes.error}`);
    if (endRes.value < startRes.value) {
      return err(`VTT block ${b}: end time (${endRes.value}) < start time (${startRes.value})`);
    }

    const textLines = blockLines.slice(timeLineIdx + 1);
    cues.push({
      index: cues.length + 1,
      start: startRes.value,
      end: endRes.value,
      lines: textLines,
      text: textLines.join('\n'),
    });
  }

  return ok(cues);
}
