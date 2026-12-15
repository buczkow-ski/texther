// spec: MCP_INTEGRATION §4, §5.1, §6 (Hardened Caption & transcription MCP tool handlers: C6, C7, C8, M4)
import { type HelperApi, type JobHandle } from '../../../bridge/helper-api';
import { type TranscriptJson as WireTranscriptJson } from '../../../bridge/helper-types';
import { type HostClient } from '../../../bridge/host-api';
import { type AppPaths, type FileSystem } from '../../../bridge/storage/types';
import { exportCaptionSet, importCaptionSet } from '../../../core/captionset/io';
import {
  createCaptionSet,
  type CaptionSet,
  type CaptionSetSegment,
  type CaptionTarget,
} from '../../../core/captionset/model';
import {
  applyOps,
  getChangedSegmentsSince,
  type CaptionOp,
} from '../../../core/captionset/ops';
import { mcpToolError } from '../../../core/mcp/errors';
import { frameRateFromWire } from '../../../core/time/framerate';
import { ticksToSeconds } from '../../../core/time/ticks';
import {
  DEFAULT_CAPTION_FORMAT,
  type CaptionFormat,
  type TranscriptJson as CoreTranscriptJson,
  type TranscriptSegment as CoreTranscriptSegment,
  type TranscriptWord,
} from '../../../core/transcript/schema';
import { segmentCaptions } from '../../../core/transcript/segment';
import { deepClone } from '../../../core/util/deep-equal';
import { createId } from '../../../core/util/ids';
import { type CaptionService } from '../captions-service';
import { type McpToolResult } from './read';

const MAX_INLINE_EXPORT_BYTES = 200 * 1024;
const ALLOWED_EXPORT_EXTS: Record<'srt' | 'vtt' | 'json' | 'txt', string> = {
  srt: '.srt',
  vtt: '.vtt',
  json: '.json',
  txt: '.txt',
};

export interface McpCaptionsDeps {
  host: HostClient;
  helper: HelperApi;
  captions: CaptionService;
  fs: FileSystem;
  paths: AppPaths;
  clientName: string;
  platform?: 'win' | 'mac';
  signal?: AbortSignal;
  onProgress?: (p: { progress: number; stage?: string; etaMs?: number }) => void;
  onUndoRegister?: (undoFn: () => Promise<void>) => void;
  onLogSummary?: (summary: string) => void;
}

async function awaitJob<R>(
  job: JobHandle<R>,
  signal?: AbortSignal,
  onProgress?: (p: { progress: number; stage?: string; etaMs?: number }) => void,
): Promise<R> {
  if (signal?.aborted) {
    await job.cancel().catch(() => {});
    throw new Error('MCP call was cancelled.');
  }
  const onAbort = (): void => {
    void job.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  const unsubProgress = onProgress
    ? job.progress$.subscribe((p) => {
        onProgress(p);
      })
    : null;
  try {
    return await job.result;
  } finally {
    unsubProgress?.();
    signal?.removeEventListener('abort', onAbort);
  }
}

type WireTranscriptCompat = WireTranscriptJson & {
  backend?: string;
  createdAt?: string;
  model?: string;
};

export function wireTranscriptToCore(
  wire: WireTranscriptJson,
  meta: { sequenceId: string; sequenceName: string; projectKey: string; fps: number; dropFrame: boolean },
): CoreTranscriptJson {
  const wWire = wire as WireTranscriptCompat;
  const words: TranscriptWord[] = [];
  const segments: CoreTranscriptSegment[] = [];
  for (let sIdx = 0; sIdx < wire.segments.length; sIdx++) {
    const seg = wire.segments[sIdx]!;
    const firstWord = words.length;
    for (const w of seg.words) {
      words.push({
        i: words.length,
        text: w.text,
        start: w.start,
        end: w.end,
        p: w.p,
        seg: sIdx,
        ...(w.lead !== undefined ? { lead: w.lead } : {}),
        ...(w.trail !== undefined ? { trail: w.trail } : {}),
      });
    }
    const lastWord = Math.max(firstWord, words.length - 1);
    segments.push({
      i: sIdx,
      start: seg.start,
      end: seg.end,
      text: seg.text,
      firstWord,
      lastWord,
    });
  }
  const rawBackend = wWire.backend;
  const backend: 'cpu' | 'vulkan' | 'metal' =
    rawBackend === 'vulkan' || rawBackend === 'metal' || rawBackend === 'cpu' ? rawBackend : 'cpu';
  const createdAt =
    typeof wWire.createdAt === 'string' && wWire.createdAt.trim().length > 0
      ? wWire.createdAt
      : new Date().toISOString();
  const model: 'fast' | 'precise' = wWire.model === 'precise' ? 'precise' : 'fast';

  return {
    format: 'texther.transcript',
    version: 1,
    createdAt,
    engine: {
      name: 'whisper.cpp',
      version: '1.7.0',
      model,
      vad: 'silero-v5.1.2',
      backend,
    },
    source: {
      kind: 'sequence',
      sequenceId: meta.sequenceId,
      sequenceName: meta.sequenceName,
      projectKey: meta.projectKey,
      range: { startSec: 0, endSec: wire.durationSec },
      tracks: [0],
      frameRate: { fps: meta.fps, dropFrame: meta.dropFrame },
    },
    language: wire.language,
    task: 'transcribe',
    durationSec: wire.durationSec,
    words,
    segments,
  };
}

/**
 * Resolves a POSIX/Windows path lexically without rejecting valid filenames containing `..` (e.g. `a..b.srt`),
 * and verifies it stays strictly inside one of the allowed root directories (C7, C8, Minor 5).
 */
export function normalizeLexicalPath(p: string): string {
  const unix = p.replace(/\\/g, '/');
  const driveMatch = /^[A-Za-z]:/.exec(unix);
  const prefix = driveMatch ? driveMatch[0] : unix.startsWith('/') ? '/' : '';
  const body = driveMatch ? unix.slice(2) : unix;
  const segments = body.split('/');
  const stack: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else stack.push('..');
    } else {
      stack.push(seg);
    }
  }
  const joined = stack.join('/');
  if (prefix === '/') return `/${joined}`;
  if (prefix) return `${prefix}/${joined}`;
  return joined;
}

export function isPathInsideRoots(
  candidatePath: string,
  allowedRoots: readonly string[],
  caseInsensitive: boolean,
): boolean {
  // Reject Windows drive-relative paths (e.g. C:foo.srt) and NTFS alternate data streams (foo.srt:bar)
  if (/^[A-Za-z]:(?![\\/])/.test(candidatePath)) return false;
  const colonIdx = candidatePath.indexOf(':', 2);
  if (colonIdx !== -1) return false;
  const norm = normalizeLexicalPath(candidatePath);
  if (norm.split('/').includes('..')) return false;
  const cmpCand = caseInsensitive ? norm.toLowerCase() : norm;
  for (const root of allowedRoots) {
    if (!root) continue;
    const normRoot = normalizeLexicalPath(root).replace(/\/+$/, '');
    const cmpRoot = caseInsensitive ? normRoot.toLowerCase() : normRoot;
    if (cmpCand === cmpRoot || cmpCand.startsWith(`${cmpRoot}/`)) {
      return true;
    }
  }
  return false;
}

function okJson(structuredContent: Record<string, unknown>): McpToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

export async function handleCaptionsTool(
  tool: string,
  args: Record<string, unknown>,
  deps: McpCaptionsDeps,
): Promise<McpToolResult | null> {
  const { host, helper, captions, fs, paths, clientName } = deps;
  const caseInsensitive = (deps.platform ?? 'win') === 'win';

  switch (tool) {
    case 'transcribe': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const snap = await host.call('sequence.snapshot', { sequenceId: seqId });
      const proj = await host.call('project.info');
      const edl = await host.call('audio.edl', {
        sequenceId: seqId,
        tracks: (args['tracks'] as number[] | undefined) ?? 'unmuted',
        range: { startTicks: '0', endTicks: snap.sequence.endTicks },
      });
      const job = await helper.transcribe({
        audio: { kind: 'edl', edl },
        model: (args['model'] as 'fast' | 'precise' | undefined) ?? 'fast',
        language: (args['language'] as string | undefined) ?? 'auto',
        task: 'transcribe',
        vad: {
          enabled: args['vad'] !== false,
          threshold: 0.5,
          minSpeechMs: 250,
          minSilenceMs: 200,
          speechPadMs: 30,
        },
        wordTimestamps: true,
        device: 'auto',
        emitPartial: false,
        ...(typeof args['glossary'] === 'string' ? { initialPrompt: args['glossary'] } : {}),
      });
      const wireTranscript = await awaitJob(job, deps.signal, deps.onProgress);
      if (deps.signal?.aborted) {
        return mcpToolError('CANCELLED', 'Transcription was cancelled.');
      }
      const coreTranscript = wireTranscriptToCore(wireTranscript, {
        sequenceId: seqId,
        sequenceName: snap.sequence.name,
        projectKey: proj?.path ?? proj?.name ?? 'unsaved',
        fps: snap.sequence.frameRate.fps,
        dropFrame: snap.sequence.frameRate.dropFrame,
      });
      await captions.saveTranscript(seqId, coreTranscript);
      deps.onLogSummary?.(`Transcribed ${coreTranscript.segments.length} segments (${coreTranscript.language})`);
      return okJson({
        status: 'done',
        transcriptId: `tr_${seqId}`,
        sequenceId: seqId,
        language: coreTranscript.language,
        wordCount: coreTranscript.words.length,
        durationSec: coreTranscript.durationSec,
        segmentCount: coreTranscript.segments.length,
      });
    }

    case 'create_captions': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const snap = await host.call('sequence.snapshot', { sequenceId: seqId });
      const frameRate = frameRateFromWire(snap.sequence.frameRate);
      const proj = await host.call('project.info');
      const projectKey = proj?.path ?? proj?.name ?? 'unsaved';

      const source = args['source'] as Record<string, unknown>;
      const kind = String(source?.['kind'] ?? 'transcript');
      let language = (args['language'] as string | undefined) ?? 'en';
      let segments: CaptionSetSegment[] = [];
      let parentCaptionSetId: string | undefined;

      const formatArg = (args['format'] as Partial<CaptionFormat> | undefined) ?? {};
      const captionFormat: CaptionFormat = {
        ...DEFAULT_CAPTION_FORMAT,
        ...formatArg,
        language,
      };

      const cutsSec = snap.videoTracks.flatMap((t) =>
        t.clips.flatMap((c) => [ticksToSeconds(BigInt(c.startTicks)), ticksToSeconds(BigInt(c.endTicks))]),
      );

      if (kind === 'transcribe') {
        const edl = await host.call('audio.edl', {
          sequenceId: seqId,
          tracks: (source['tracks'] as number[] | undefined) ?? 'unmuted',
          range: { startTicks: '0', endTicks: snap.sequence.endTicks },
        });
        const job = await helper.transcribe({
          audio: { kind: 'edl', edl },
          model: (source['model'] as 'fast' | 'precise' | undefined) ?? 'fast',
          language: (source['language'] as string | undefined) ?? language,
          task: 'transcribe',
          vad: {
            enabled: true,
            threshold: 0.5,
            minSpeechMs: 250,
            minSilenceMs: 200,
            speechPadMs: 30,
          },
          wordTimestamps: true,
          device: 'auto',
          emitPartial: false,
        });
        const wireTranscript = await awaitJob(job, deps.signal, deps.onProgress);
        if (deps.signal?.aborted) {
          return mcpToolError('CANCELLED', 'Caption creation was cancelled.');
        }
        const coreTranscript = wireTranscriptToCore(wireTranscript, {
          sequenceId: seqId,
          sequenceName: snap.sequence.name,
          projectKey,
          fps: frameRate.fps,
          dropFrame: frameRate.dropFrame,
        });
        await captions.saveTranscript(seqId, coreTranscript);
        language = (args['language'] as string | undefined) ?? coreTranscript.language;
        const capSegs = segmentCaptions(coreTranscript.words, { ...captionFormat, language }, cutsSec, frameRate);
        segments = capSegs.map((c) => ({
          id: createId('seg'),
          start: c.start,
          end: c.end,
          text: c.lines.join('\n'),
          words: coreTranscript.words.slice(c.firstWord, c.lastWord + 1),
        }));
      } else if (kind === 'transcript') {
        const tr = await captions.getTranscript(seqId);
        if (!tr) return mcpToolError('NO_TRANSCRIPT', `No transcript found for sequence ${seqId}.`);
        language = (args['language'] as string | undefined) ?? tr.language;
        const capSegs = segmentCaptions(tr.words, { ...captionFormat, language }, cutsSec, frameRate);
        segments = capSegs.map((c) => ({
          id: createId('seg'),
          start: c.start,
          end: c.end,
          text: c.lines.join('\n'),
          words: tr.words.slice(c.firstWord, c.lastWord + 1),
        }));
      } else if (kind === 'segments') {
        const rawSegs =
          (source['segments'] as { start: number; end: number; text: string; speaker?: string }[]) ?? [];
        segments = rawSegs.map((s) => ({
          id: createId('seg'),
          start: s.start,
          end: s.end,
          text: s.text,
          ...(s.speaker ? { speaker: s.speaker } : {}),
        }));
      } else if (kind === 'srt') {
        // C7: Enforce allowlist (project folder or Texther Media folder) + .srt/.vtt extension before checking existence
        const srtPath = String(source['path'] ?? '');
        const projectDir = proj?.path ? fs.dirname(proj.path) : null;
        const mediaDir = paths.projectMediaDir(proj?.path ?? null, 'Captions');
        const allowedRoots = [projectDir ?? '', mediaDir].filter(Boolean);
        const lowerExt = srtPath.toLowerCase();
        if (
          !isPathInsideRoots(srtPath, allowedRoots, caseInsensitive) ||
          !(lowerExt.endsWith('.srt') || lowerExt.endsWith('.vtt'))
        ) {
          return mcpToolError(
            'PATH_NOT_ALLOWED',
            'SRT import path must be an .srt/.vtt file inside the active project folder or Texther Media folder.',
          );
        }
        if (!(await fs.exists(srtPath))) {
          return mcpToolError('NOT_FOUND', 'Requested subtitle file does not exist inside the allowed folder.');
        }
        const content = await fs.readText(srtPath);
        const imported = importCaptionSet(content, lowerExt.endsWith('.vtt') ? 'vtt' : 'srt', {
          name: String(args['name'] ?? 'Imported Captions'),
          projectKey,
          sequenceId: seqId,
          language,
          createdBy: `mcp:${clientName}`,
        });
        if (!imported.ok) return mcpToolError('INVALID_OP', imported.error);
        segments = imported.value.segments;
      } else if (kind === 'captionSet') {
        const srcId = String(source['captionSetId'] ?? '');
        const srcSet = await captions.getSet(srcId);
        if (!srcSet) return mcpToolError('NOT_FOUND', `Source caption set "${srcId}" not found.`);
        parentCaptionSetId = srcSet.id;
        segments = deepClone(srcSet.segments);
      }

      const styleArg = (args['style'] as { preset?: string; settings?: Record<string, unknown> } | undefined) ?? {};
      const newSet = createCaptionSet({
        name: String(args['name'] ?? `Captions (${language})`),
        projectKey,
        sequenceId: seqId,
        language,
        createdBy: `mcp:${clientName}`,
        createdAt: new Date().toISOString(),
        captionFormat: { ...captionFormat, language },
        style: {
          ...(styleArg.preset ? { preset: styleArg.preset } : {}),
          settings: styleArg.settings ?? {},
        },
        segments,
        ...(parentCaptionSetId ? { source: { parentCaptionSetId } } : {}),
      });

      await captions.saveSet(newSet, clientName);

      const shouldRender = args['render'] !== false;
      let finalSet = newSet;
      let renderedSummary = {
        done: false,
        clipsCreated: 0,
        clipsUpdated: 0,
        clipsRemoved: 0,
        trackIndex: 0,
        warnings: [] as string[],
      };
      if (shouldRender) {
        const res = await captions.renderSet(newSet, {
          target: (args['target'] as 'auto' | CaptionTarget | undefined) ?? 'auto',
        });
        finalSet = res.set;
        renderedSummary = res.summary;
      }

      deps.onUndoRegister?.(async () => {
        await captions.deleteSet(finalSet.id);
      });
      deps.onLogSummary?.(`Created caption set "${finalSet.name}" (${finalSet.segments.length} segments)`);

      return okJson({
        captionSetId: finalSet.id,
        revision: finalSet.revision,
        segmentCount: finalSet.segments.length,
        language: finalSet.language,
        target: finalSet.target,
        rendered: renderedSummary,
      });
    }

    case 'edit_captions': {
      const id = String(args['captionSetId'] ?? '');
      const set = await captions.getSet(id);
      if (!set) return mcpToolError('NOT_FOUND', `Caption set "${id}" not found.`);

      const expectedRevision = args['expectedRevision'] as number | undefined;
      if (expectedRevision !== undefined && expectedRevision !== set.revision) {
        const changedIds = getChangedSegmentsSince(set, expectedRevision);
        return mcpToolError(
          'REVISION_CONFLICT',
          `Expected revision ${expectedRevision}, but current revision is ${set.revision}.`,
          undefined,
          {
            captionSetId: set.id,
            expectedRevision,
            currentRevision: set.revision,
            changedSegmentIds: changedIds,
          },
        );
      }

      const snap = await host.call('sequence.snapshot', { sequenceId: set.sequenceId });
      const frameRate = frameRateFromWire(snap.sequence.frameRate);
      const durationSec = Math.max(1, ticksToSeconds(BigInt(snap.sequence.endTicks)));
      const beforeSnapshot = deepClone(set);

      const ops = (args['ops'] as CaptionOp[]) ?? [];
      const applied = applyOps(set, ops, {
        frameRate,
        sequenceDurationSec: durationSec,
        by: `mcp:${clientName}`,
        nowIso: new Date().toISOString(),
        summary: `MCP edit (${ops.length} ops)`,
      });

      if (!applied.ok) {
        return mcpToolError('INVALID_OP', `${applied.error.code}: ${applied.error.message}`, undefined, {
          opIndex: applied.error.opIndex,
        });
      }

      let updated = await captions.saveSet(applied.value.set, clientName);
      let renderedSummary = {
        done: false,
        clipsCreated: 0,
        clipsUpdated: 0,
        clipsRemoved: 0,
        trackIndex: updated.render?.trackIndex ?? 0,
        warnings: [...applied.value.warnings],
      };

      if (args['render'] !== false) {
        const res = await captions.renderSet(updated);
        updated = res.set;
        renderedSummary = {
          ...res.summary,
          warnings: [...applied.value.warnings, ...res.summary.warnings],
        };
      }

      deps.onUndoRegister?.(async () => {
        await captions.saveSet(beforeSnapshot, 'undo');
      });
      deps.onLogSummary?.(`Edited "${updated.name}" -> rev ${updated.revision} (${applied.value.changed.size} changed)`);

      return okJson({
        captionSetId: updated.id,
        revision: updated.revision,
        segmentCount: updated.segments.length,
        language: updated.language,
        target: updated.target,
        rendered: renderedSummary,
        changedSegmentIds: [...applied.value.changed],
      });
    }

    case 'style_captions': {
      const id = String(args['captionSetId'] ?? '');
      const set = await captions.getSet(id);
      if (!set) return mcpToolError('NOT_FOUND', `Caption set "${id}" not found.`);
      const expectedRevision = args['expectedRevision'] as number | undefined;
      if (expectedRevision !== undefined && expectedRevision !== set.revision) {
        return mcpToolError(
          'REVISION_CONFLICT',
          `Expected revision ${expectedRevision}, but current revision is ${set.revision}.`,
        );
      }
      const beforeSnapshot = deepClone(set);
      const styleArg = (args['style'] as { preset?: string; settings?: Record<string, unknown> } | undefined) ?? {};
      const nextPreset =
        typeof styleArg.preset === 'string'
          ? styleArg.preset
          : typeof args['preset'] === 'string'
            ? args['preset']
            : set.style.preset;
      const nextSettings = {
        ...set.style.settings,
        ...(styleArg.settings ?? (args['settings'] as Record<string, unknown> | undefined) ?? {}),
      };
      const reqTarget = args['target'] as 'auto' | CaptionTarget | undefined;
      const nextTarget: CaptionTarget = reqTarget && reqTarget !== 'auto' ? reqTarget : set.target;

      const nextSet: CaptionSet = {
        ...set,
        target: nextTarget,
        style: {
          ...(nextPreset ? { preset: nextPreset } : {}),
          settings: nextSettings,
        },
        revision: set.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      let saved = await captions.saveSet(nextSet, clientName);
      let renderedSummary = {
        done: false,
        clipsCreated: 0,
        clipsUpdated: 0,
        clipsRemoved: 0,
        trackIndex: saved.render?.trackIndex ?? 0,
        warnings: [] as string[],
      };

      if (args['render'] !== false) {
        const res = await captions.renderSet(saved, {
          ...(reqTarget ? { target: reqTarget } : {}),
          force: true,
        });
        saved = res.set;
        renderedSummary = res.summary;
      }

      deps.onUndoRegister?.(async () => {
        await captions.saveSet(beforeSnapshot, 'undo');
      });
      deps.onLogSummary?.(`Styled "${saved.name}" -> rev ${saved.revision}`);

      return okJson({
        captionSetId: saved.id,
        revision: saved.revision,
        segmentCount: saved.segments.length,
        language: saved.language,
        target: saved.target,
        rendered: renderedSummary,
      });
    }

    case 'render_captions': {
      const id = String(args['captionSetId'] ?? '');
      const set = await captions.getSet(id);
      if (!set) return mcpToolError('NOT_FOUND', `Caption set "${id}" not found.`);
      const beforeSnapshot = deepClone(set);

      const res = await captions.renderSet(set, {
        ...(args['target'] ? { target: args['target'] as 'auto' | CaptionTarget } : {}),
        ...(typeof args['trackIndex'] === 'number' ? { trackIndex: args['trackIndex'] } : {}),
        force: Boolean(args['forceFullRender'] ?? args['force']),
      });

      deps.onUndoRegister?.(async () => {
        await captions.saveSet(beforeSnapshot, 'undo');
      });
      deps.onLogSummary?.(
        `Rendered "${res.set.name}" (+${res.summary.clipsCreated}/~${res.summary.clipsUpdated}/-${res.summary.clipsRemoved})`,
      );

      return okJson({
        captionSetId: res.set.id,
        revision: res.set.revision,
        segmentCount: res.set.segments.length,
        language: res.set.language,
        target: res.set.target,
        rendered: res.summary,
      });
    }

    case 'export_captions': {
      const id = String(args['captionSetId'] ?? '');
      const set = await captions.getSet(id);
      if (!set) return mcpToolError('NOT_FOUND', `Caption set "${id}" not found.`);

      const format = (args['format'] as 'srt' | 'vtt' | 'json' | 'txt' | undefined) ?? 'srt';
      const content = exportCaptionSet(set, format);
      const byteLength = new TextEncoder().encode(content).byteLength;
      const outPath = args['path'] as string | undefined;
      const returnInline = Boolean(args['returnInline']);

      if (outPath) {
        // C8: enforce matching extension, project/Texther Media root allowlist, and refuse overwriting existing files
        const expectedExt = ALLOWED_EXPORT_EXTS[format];
        if (!outPath.toLowerCase().endsWith(expectedExt)) {
          return mcpToolError(
            'PATH_NOT_ALLOWED',
            `Export path must end with "${expectedExt}" for format "${format}".`,
          );
        }
        const proj = await host.call('project.info');
        const projectDir = proj?.path ? fs.dirname(proj.path) : null;
        const mediaDir = paths.projectMediaDir(proj?.path ?? null, 'Captions');
        const allowedRoots = [projectDir ?? '', mediaDir].filter(Boolean);
        if (!isPathInsideRoots(outPath, allowedRoots, caseInsensitive)) {
          return mcpToolError(
            'PATH_NOT_ALLOWED',
            'Export path must be inside the active project folder or Texther Media folder.',
          );
        }
        if (await fs.exists(outPath)) {
          return mcpToolError(
            'PATH_NOT_ALLOWED',
            'Refusing to overwrite an existing file. Choose a new filename.',
          );
        }
        await fs.mkdir(fs.dirname(outPath));
        await fs.writeText(outPath, content);
        deps.onLogSummary?.(`Exported ${format} (${byteLength} bytes) to file`);
        return okJson({
          format,
          path: outPath,
          bytesWritten: byteLength,
          ...(returnInline && byteLength <= MAX_INLINE_EXPORT_BYTES ? { content } : {}),
        });
      }

      // C8: enforce 200 KB cap on inline export payload
      if (byteLength > MAX_INLINE_EXPORT_BYTES) {
        return mcpToolError(
          'INVALID_OP',
          `Inline export exceeds 200 KB (${byteLength} bytes). Pass a "path" inside the project folder instead.`,
        );
      }
      deps.onLogSummary?.(`Exported ${format} inline (${byteLength} bytes)`);
      return okJson({
        format,
        bytesWritten: byteLength,
        content,
      });
    }

    case 'delete_caption_set': {
      const id = String(args['captionSetId'] ?? '');
      const set = await captions.getSet(id);
      if (!set) return mcpToolError('NOT_FOUND', `Caption set "${id}" not found.`);
      const backup = deepClone(set);
      const removeFromTimeline = Boolean(args['removeFromTimeline']);
      const warnings: string[] = [];
      let clipsRemoved = 0;

      if (removeFromTimeline && set.render?.segmentClips) {
        const refs = Object.values(set.render.segmentClips).flat();
        if (refs.length > 0) {
          try {
            const snap = await host.call('sequence.snapshot', { sequenceId: set.sequenceId });
            const clipRefs = snap.videoTracks.flatMap((t) =>
              t.clips.filter((c) => refs.includes(c.ref.nodeId)).map((c) => c.ref),
            );
            if (clipRefs.length > 0) {
              await host.call('clip.remove', { clips: clipRefs, ripple: false });
              clipsRemoved = clipRefs.length;
            }
          } catch (err) {
            warnings.push(err instanceof Error ? err.message : String(err));
          }
        }
      }

      await captions.deleteSet(id);
      deps.onUndoRegister?.(async () => {
        await captions.saveSet(backup, 'undo');
      });
      deps.onLogSummary?.(`Deleted caption set "${set.name}" (removed ${clipsRemoved} clips)`);
      return okJson({
        captionSetId: id,
        deleted: true,
        clipsRemoved,
        warnings,
      });
    }

    default:
      return null;
  }
}
