// spec: FEATURES §2.9, MCP_INTEGRATION §5, §6
import { interpolateWords } from '../captions/interpolate-words';
import type { FrameRate } from '../time/framerate';
import { secondsToTicks, ticksToSeconds } from '../time/ticks';
import { parseSrt, parseVtt, writeSrt, writeVtt } from '../transcript/srt';
import type { IdFactory } from '../util/ids';
import { err, ok, type Result } from '../util/result';
import {
  createCaptionSet,
  createSegmentId,
  type CaptionSet,
  type CaptionSetSegment,
  type CaptionTarget,
} from './model';

export type CaptionExportFormat = 'srt' | 'vtt' | 'json' | 'txt';
export type CaptionImportFormat = 'srt' | 'vtt' | 'json';

export interface ImportCaptionSetMeta {
  name: string;
  projectKey: string;
  sequenceId: string;
  language: string;
  target?: CaptionTarget;
  createdBy?: 'user' | `mcp:${string}`;
  nowIso?: string;
  frameRate?: FrameRate;
  idFactory?: IdFactory;
}

export function exportCaptionSet(set: CaptionSet, format: CaptionExportFormat): string {
  switch (format) {
    case 'srt':
      return writeSrt(
        set.segments.map((s) => ({ start: s.start, end: s.end, text: s.text })),
        { bom: true },
      );
    case 'vtt':
      return writeVtt(set.segments.map((s) => ({ start: s.start, end: s.end, text: s.text })));
    case 'json':
      return JSON.stringify(set, null, 2);
    case 'txt':
      return set.segments.map((s) => s.text).join('\n\n') + (set.segments.length > 0 ? '\n' : '');
  }
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function validateCaptionSetJson(raw: unknown): Result<CaptionSet, string> {
  if (!isRecord(raw)) return err('CaptionSet JSON must be an object');
  if (raw['format'] !== 'texther.captionset') {
    return err('CaptionSet format must be "texther.captionset"');
  }
  if (raw['version'] !== 1) return err('CaptionSet version must be 1');
  if (typeof raw['id'] !== 'string' || raw['id'].length === 0) {
    return err('CaptionSet.id must be a non-empty string');
  }
  if (typeof raw['name'] !== 'string') return err('CaptionSet.name must be a string');
  if (typeof raw['language'] !== 'string') return err('CaptionSet.language must be a string');
  if (!Array.isArray(raw['segments'])) return err('CaptionSet.segments must be an array');

  for (let i = 0; i < raw['segments'].length; i++) {
    const s = raw['segments'][i];
    if (!isRecord(s)) return err(`segments[${i}] must be an object`);
    if (typeof s['id'] !== 'string' || s['id'].length === 0) {
      return err(`segments[${i}].id must be a non-empty string`);
    }
    if (typeof s['start'] !== 'number' || typeof s['end'] !== 'number' || s['end'] < s['start']) {
      return err(`segments[${i}] has invalid start/end`);
    }
    if (typeof s['text'] !== 'string') return err(`segments[${i}].text must be a string`);
  }

  return ok(raw as unknown as CaptionSet);
}

export function importCaptionSet(
  content: string,
  format: CaptionImportFormat,
  meta: ImportCaptionSetMeta,
): Result<CaptionSet, string> {
  if (format === 'json') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      return err(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
    return validateCaptionSetJson(parsed);
  }

  const cuesRes = format === 'srt' ? parseSrt(content) : parseVtt(content);
  if (!cuesRes.ok) return cuesRes;

  const snap = (sec: number): number =>
    meta.frameRate ? ticksToSeconds(secondsToTicks(sec, meta.frameRate, 'nearest')) : sec;

  const segments: CaptionSetSegment[] = cuesRes.value.map((cue) => {
    const start = snap(cue.start);
    const end = Math.max(start, snap(cue.end));
    return {
      id: createSegmentId(meta.idFactory),
      start,
      end,
      text: cue.text,
      words: interpolateWords(cue.text, start, end, { language: meta.language }),
    };
  });

  return ok(
    createCaptionSet({
      name: meta.name,
      projectKey: meta.projectKey,
      sequenceId: meta.sequenceId,
      language: meta.language,
      ...(meta.target !== undefined ? { target: meta.target } : {}),
      ...(meta.createdBy !== undefined ? { createdBy: meta.createdBy } : {}),
      ...(meta.nowIso !== undefined ? { createdAt: meta.nowIso } : {}),
      ...(meta.idFactory !== undefined ? { idFactory: meta.idFactory } : {}),
      segments,
    }),
  );
}
