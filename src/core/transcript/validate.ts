// spec: FEATURES §2.4
import { err, ok, type Result } from '../util/result';
import type {
  CaptionSegment,
  TranscriptEngine,
  TranscriptJson,
  TranscriptSegment,
  TranscriptSource,
  TranscriptWord,
} from './schema';

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function isFiniteNonNeg(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

function isNonNegInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0;
}

function validateEngine(x: unknown): Result<TranscriptEngine, string> {
  if (!isRecord(x)) return err('engine must be an object');
  if (x['name'] !== 'whisper.cpp') return err('engine.name must be "whisper.cpp"');
  if (typeof x['version'] !== 'string' || x['version'].length === 0) {
    return err('engine.version must be a non-empty string');
  }
  if (x['model'] !== 'fast' && x['model'] !== 'precise') {
    return err('engine.model must be "fast" or "precise"');
  }
  if (x['vad'] !== null && x['vad'] !== 'silero-v5.1.2') {
    return err('engine.vad must be "silero-v5.1.2" or null');
  }
  if (x['backend'] !== 'cpu' && x['backend'] !== 'vulkan' && x['backend'] !== 'metal') {
    return err('engine.backend must be "cpu", "vulkan", or "metal"');
  }
  if (x['device'] !== undefined && typeof x['device'] !== 'string') {
    return err('engine.device must be a string when present');
  }
  const engine: TranscriptEngine = {
    name: 'whisper.cpp',
    version: x['version'],
    model: x['model'],
    vad: x['vad'],
    backend: x['backend'],
  };
  if (typeof x['device'] === 'string') {
    engine.device = x['device'];
  }
  return ok(engine);
}

function validateSource(x: unknown): Result<TranscriptSource, string> {
  if (!isRecord(x)) return err('source must be an object');
  if (x['kind'] === 'file') {
    if (typeof x['path'] !== 'string' || x['path'].length === 0) {
      return err('source.path must be a non-empty string');
    }
    return ok({ kind: 'file', path: x['path'] });
  }
  if (x['kind'] === 'sequence') {
    if (typeof x['sequenceId'] !== 'string' || x['sequenceId'].length === 0) {
      return err('source.sequenceId must be a non-empty string');
    }
    if (typeof x['sequenceName'] !== 'string') {
      return err('source.sequenceName must be a string');
    }
    if (typeof x['projectKey'] !== 'string') {
      return err('source.projectKey must be a string');
    }
    const range = x['range'];
    if (
      !isRecord(range) ||
      !isFiniteNonNeg(range['startSec']) ||
      !isFiniteNonNeg(range['endSec']) ||
      range['endSec'] < range['startSec']
    ) {
      return err('source.range must have valid startSec <= endSec');
    }
    const tracks = x['tracks'];
    if (!Array.isArray(tracks) || !tracks.every((t) => isNonNegInt(t))) {
      return err('source.tracks must be an array of non-negative integers');
    }
    const frameRate = x['frameRate'];
    if (
      !isRecord(frameRate) ||
      typeof frameRate['fps'] !== 'number' ||
      !Number.isFinite(frameRate['fps']) ||
      frameRate['fps'] <= 0 ||
      typeof frameRate['dropFrame'] !== 'boolean'
    ) {
      return err('source.frameRate must have positive fps and boolean dropFrame');
    }
    return ok({
      kind: 'sequence',
      sequenceId: x['sequenceId'],
      sequenceName: x['sequenceName'],
      projectKey: x['projectKey'],
      range: { startSec: range['startSec'], endSec: range['endSec'] },
      tracks: tracks as number[],
      frameRate: { fps: frameRate['fps'], dropFrame: frameRate['dropFrame'] },
    });
  }
  return err('source.kind must be "sequence" or "file"');
}

function validateWords(raw: unknown, durationSec: number): Result<TranscriptWord[], string> {
  if (!Array.isArray(raw)) return err('words must be an array');
  const maxEnd = durationSec + 1;
  const words: TranscriptWord[] = [];
  let prevEnd = 0;

  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];
    if (!isRecord(item)) return err(`words[${idx}] must be an object`);
    if (item['i'] !== idx) return err(`words[${idx}].i must equal ${idx}`);
    if (typeof item['text'] !== 'string') return err(`words[${idx}].text must be a string`);
    const start = item['start'];
    const end = item['end'];
    if (!isFiniteNonNeg(start) || !isFiniteNonNeg(end)) {
      return err(`words[${idx}] start/end must be finite non-negative numbers`);
    }
    if (start > end) {
      return err(`words[${idx}] start (${start}) > end (${end})`);
    }
    if (end > maxEnd) {
      return err(`words[${idx}] end (${end}) exceeds durationSec + 1 (${maxEnd})`);
    }
    if (idx > 0 && start < prevEnd - 1e-6) {
      return err(`words[${idx}] overlaps previous word (${start} < ${prevEnd})`);
    }
    const p = item['p'];
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) {
      return err(`words[${idx}].p must be in [0, 1]`);
    }
    const seg = item['seg'];
    if (!isNonNegInt(seg)) {
      return err(`words[${idx}].seg must be a non-negative integer`);
    }
    if (item['lead'] !== undefined && typeof item['lead'] !== 'string') {
      return err(`words[${idx}].lead must be a string`);
    }
    if (item['trail'] !== undefined && typeof item['trail'] !== 'string') {
      return err(`words[${idx}].trail must be a string`);
    }
    if (item['replaced'] !== undefined && typeof item['replaced'] !== 'string') {
      return err(`words[${idx}].replaced must be a string`);
    }
    const w: TranscriptWord = { i: idx, text: item['text'], start, end, p, seg };
    if (typeof item['lead'] === 'string') w.lead = item['lead'];
    if (typeof item['trail'] === 'string') w.trail = item['trail'];
    if (typeof item['replaced'] === 'string') w.replaced = item['replaced'];
    words.push(w);
    prevEnd = end;
  }
  return ok(words);
}

function validateSegments(
  raw: unknown,
  wordCount: number,
  durationSec: number,
): Result<TranscriptSegment[], string> {
  if (!Array.isArray(raw)) return err('segments must be an array');
  const maxEnd = durationSec + 1;
  const segments: TranscriptSegment[] = [];
  let prevStart = 0;

  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];
    if (!isRecord(item)) return err(`segments[${idx}] must be an object`);
    if (item['i'] !== idx) return err(`segments[${idx}].i must equal ${idx}`);
    const start = item['start'];
    const end = item['end'];
    if (!isFiniteNonNeg(start) || !isFiniteNonNeg(end)) {
      return err(`segments[${idx}] start/end must be finite non-negative numbers`);
    }
    if (start > end) {
      return err(`segments[${idx}] start (${start}) > end (${end})`);
    }
    if (end > maxEnd) {
      return err(`segments[${idx}] end (${end}) exceeds durationSec + 1 (${maxEnd})`);
    }
    if (idx > 0 && start < prevStart - 1e-6) {
      return err(`segments[${idx}] is not monotonic in start (${start} < ${prevStart})`);
    }
    if (typeof item['text'] !== 'string') return err(`segments[${idx}].text must be a string`);
    const firstWord = item['firstWord'];
    const lastWord = item['lastWord'];
    if (!isNonNegInt(firstWord) || !isNonNegInt(lastWord)) {
      return err(`segments[${idx}] firstWord/lastWord must be non-negative integers`);
    }
    if (wordCount > 0) {
      if (firstWord > lastWord || lastWord >= wordCount) {
        return err(
          `segments[${idx}] word indices [${firstWord}, ${lastWord}] out of range (wordCount=${wordCount})`,
        );
      }
    }
    if (
      item['noSpeechProb'] !== undefined &&
      (typeof item['noSpeechProb'] !== 'number' ||
        !Number.isFinite(item['noSpeechProb']) ||
        item['noSpeechProb'] < 0 ||
        item['noSpeechProb'] > 1)
    ) {
      return err(`segments[${idx}].noSpeechProb must be in [0, 1]`);
    }
    const seg: TranscriptSegment = {
      i: idx,
      start,
      end,
      text: item['text'],
      firstWord,
      lastWord,
    };
    if (typeof item['noSpeechProb'] === 'number') {
      seg.noSpeechProb = item['noSpeechProb'];
    }
    segments.push(seg);
    prevStart = start;
  }
  return ok(segments);
}

function validateCaptions(
  raw: unknown,
  wordCount: number,
  durationSec: number,
): Result<CaptionSegment[], string> {
  if (!Array.isArray(raw)) return err('captions must be an array');
  const maxEnd = durationSec + 1;
  const captions: CaptionSegment[] = [];
  let prevEnd = 0;

  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];
    if (!isRecord(item)) return err(`captions[${idx}] must be an object`);
    if (item['i'] !== idx) return err(`captions[${idx}].i must equal ${idx}`);
    const start = item['start'];
    const end = item['end'];
    if (!isFiniteNonNeg(start) || !isFiniteNonNeg(end)) {
      return err(`captions[${idx}] start/end must be finite non-negative numbers`);
    }
    if (start > end) {
      return err(`captions[${idx}] start (${start}) > end (${end})`);
    }
    if (end > maxEnd) {
      return err(`captions[${idx}] end (${end}) exceeds durationSec + 1 (${maxEnd})`);
    }
    if (idx > 0 && start < prevEnd - 1e-6) {
      return err(`captions[${idx}] overlaps previous caption (${start} < ${prevEnd})`);
    }
    const lines = item['lines'];
    if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string')) {
      return err(`captions[${idx}].lines must be an array of strings`);
    }
    const firstWord = item['firstWord'];
    const lastWord = item['lastWord'];
    if (!isNonNegInt(firstWord) || !isNonNegInt(lastWord)) {
      return err(`captions[${idx}] firstWord/lastWord must be non-negative integers`);
    }
    if (wordCount > 0 && (firstWord > lastWord || lastWord >= wordCount)) {
      return err(`captions[${idx}] word range [${firstWord}, ${lastWord}] out of bounds`);
    }
    captions.push({
      i: idx,
      start,
      end,
      lines: lines as string[],
      firstWord,
      lastWord,
    });
    prevEnd = end;
  }
  return ok(captions);
}

export function validateTranscript(x: unknown): Result<TranscriptJson, string> {
  if (!isRecord(x)) return err('Transcript must be an object');
  if (x['format'] !== 'texther.transcript') {
    return err('format must be "texther.transcript"');
  }
  if (x['version'] !== 1) return err('version must be 1');
  if (typeof x['createdAt'] !== 'string' || Number.isNaN(Date.parse(x['createdAt']))) {
    return err('createdAt must be a valid ISO 8601 timestamp');
  }
  const engineRes = validateEngine(x['engine']);
  if (!engineRes.ok) return engineRes;

  if (typeof x['language'] !== 'string' || x['language'].trim().length === 0) {
    return err('language must be a non-empty string');
  }
  if (
    x['languageProbability'] !== undefined &&
    (typeof x['languageProbability'] !== 'number' ||
      !Number.isFinite(x['languageProbability']) ||
      x['languageProbability'] < 0 ||
      x['languageProbability'] > 1)
  ) {
    return err('languageProbability must be in [0, 1]');
  }
  if (x['task'] !== 'transcribe' && x['task'] !== 'translate') {
    return err('task must be "transcribe" or "translate"');
  }
  const sourceRes = validateSource(x['source']);
  if (!sourceRes.ok) return sourceRes;

  const durationSec = x['durationSec'];
  if (!isFiniteNonNeg(durationSec)) {
    return err('durationSec must be a finite non-negative number');
  }

  const wordsRes = validateWords(x['words'], durationSec);
  if (!wordsRes.ok) return wordsRes;

  const segmentsRes = validateSegments(x['segments'], wordsRes.value.length, durationSec);
  if (!segmentsRes.ok) return segmentsRes;

  // Verify word.seg references valid segment when segments exist
  if (segmentsRes.value.length > 0) {
    for (const w of wordsRes.value) {
      if (w.seg >= segmentsRes.value.length) {
        return err(`words[${w.i}].seg (${w.seg}) exceeds segments length (${segmentsRes.value.length})`);
      }
    }
  }

  const out: TranscriptJson = {
    format: 'texther.transcript',
    version: 1,
    createdAt: x['createdAt'],
    engine: engineRes.value,
    language: x['language'],
    task: x['task'],
    source: sourceRes.value,
    durationSec,
    words: wordsRes.value,
    segments: segmentsRes.value,
  };

  if (typeof x['languageProbability'] === 'number') {
    out.languageProbability = x['languageProbability'];
  }

  if (x['captions'] !== undefined) {
    const captionsRes = validateCaptions(x['captions'], wordsRes.value.length, durationSec);
    if (!captionsRes.ok) return captionsRes;
    out.captions = captionsRes.value;
  }

  return ok(out);
}
