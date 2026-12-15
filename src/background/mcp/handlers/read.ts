// spec: MCP_INTEGRATION §3.1, §5 (Read-only MCP tool handlers: 10 tools strictly aligned with outputSchema)
import { type HelperApi } from '../../../bridge/helper-api';
import { type HostClient } from '../../../bridge/host-api';
import { type SettingsStore } from '../../../bridge/storage/settings-store';
import { type AppPaths, type FileSystem } from '../../../bridge/storage/types';
import { mcpToolError, type McpToolErrorResult } from '../../../core/mcp/errors';
import { type CommandPermissionSpec } from '../../../core/mcp/types';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { resolveLocale } from '../../../panel/i18n/index';
import { type CaptionService } from '../captions-service';

export type McpContentItem =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

export interface McpToolSuccessResult {
  readonly isError?: false;
  readonly content: readonly McpContentItem[];
  readonly structuredContent: Record<string, unknown>;
}

export type McpToolResult = McpToolSuccessResult | McpToolErrorResult;

export interface McpJobState {
  jobId: string;
  tool: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;
  stage?: string;
  result?: McpToolResult;
  error?: string;
  cancel?: () => Promise<void>;
}

export interface McpReadDeps {
  host: HostClient;
  helper: HelperApi;
  settings: SettingsStore;
  captions: CaptionService;
  fs: FileSystem;
  paths: AppPaths;
  hostUiLocale: string;
  signal?: AbortSignal;
  getJob(jobId: string): McpJobState | undefined;
  listCommands(): readonly CommandPermissionSpec[];
}

const MARKER_COLOR_NAMES = [
  'green',
  'red',
  'purple',
  'orange',
  'yellow',
  'white',
  'blue',
  'cyan',
] as const;

function okJson(structuredContent: Record<string, unknown>): McpToolSuccessResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export async function handleReadTool(
  tool: string,
  args: Record<string, unknown>,
  deps: McpReadDeps,
): Promise<McpToolResult | null> {
  const { host, helper, settings, captions, fs, paths, signal } = deps;

  if (signal?.aborted) {
    return mcpToolError('CANCELLED', 'MCP call was cancelled.');
  }

  switch (tool) {
    case 'texther_status': {
      const [caps, proj, activeSeq, models] = await Promise.all([
        host.call('app.caps'),
        host.call('project.info'),
        host.call('sequence.active'),
        helper.models().catch(() => []),
      ]);
      const s = settings.all();
      const uiLanguage = resolveLocale(s.ui.language, [deps.hostUiLocale]);
      const status = helper.status();
      return okJson({
        textherVersion: '0.1.0',
        helperVersion: status.health?.version ?? null,
        helperState: status.state,
        premiereVersion: caps.premiereVersion ?? null,
        projectName: proj?.name ?? null,
        activeSequence: activeSeq
          ? { id: activeSeq.sequenceId, name: activeSeq.name }
          : null,
        capabilities: caps,
        modelsInstalled: models.filter((m) => m.present).map((m) => m.id),
        uiLanguage,
        mcpPermission: s.mcp.permission,
        allowFrames: s.mcp.allowFrames,
      });
    }

    case 'list_sequences': {
      const seqs = await host.call('project.listSequences');
      const active = await host.call('sequence.active');
      const limit = Number(args['limit'] ?? 200);
      const offset = Number(args['offset'] ?? 0);
      const page = seqs.slice(offset, offset + limit).map((seq) => ({
        id: seq.sequenceId,
        name: seq.name,
        durationSec: Math.max(0, ticksToSeconds(BigInt(seq.durationTicks))),
        fps: seq.fps,
        width: Math.max(1, seq.width),
        height: Math.max(1, seq.height),
        isActive: seq.sequenceId === active?.sequenceId || seq.isActive,
      }));
      return okJson({
        sequences: page,
        total: seqs.length,
      });
    }

    case 'get_sequence': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const includeClips = Boolean(args['includeClips']);
      const limit = Number(args['limit'] ?? 200);
      const offset = Number(args['offset'] ?? 0);
      const snap = await host.call('sequence.snapshot', {
        sequenceId: seqId,
        components: false,
        markers: true,
      });
      const tracks = [
        ...snap.videoTracks.map((t) => ({
          type: 'video',
          index: t.index,
          name: t.name,
          muted: t.muted,
          locked: t.locked,
          clipCount: t.clips.length,
        })),
        ...snap.audioTracks.map((t) => ({
          type: 'audio',
          index: t.index,
          name: t.name,
          muted: t.muted,
          locked: t.locked,
          clipCount: t.clips.length,
        })),
      ];
      const allClips = [
        ...snap.videoTracks.flatMap((t) =>
          t.clips.map((c) => ({
            trackType: 'video',
            trackIndex: t.index,
            nodeId: c.ref.nodeId,
            name: c.name,
            startSec: ticksToSeconds(BigInt(c.startTicks)),
            endSec: ticksToSeconds(BigInt(c.endTicks)),
            disabled: c.disabled,
            selected: c.selected,
            mediaType: c.mediaType,
          })),
        ),
        ...snap.audioTracks.flatMap((t) =>
          t.clips.map((c) => ({
            trackType: 'audio',
            trackIndex: t.index,
            nodeId: c.ref.nodeId,
            name: c.name,
            startSec: ticksToSeconds(BigInt(c.startTicks)),
            endSec: ticksToSeconds(BigInt(c.endTicks)),
            disabled: c.disabled,
            selected: c.selected,
            mediaType: c.mediaType,
          })),
        ),
      ];
      return okJson({
        id: snap.sequence.sequenceId,
        name: snap.sequence.name,
        durationSec: Math.max(0, ticksToSeconds(BigInt(snap.sequence.endTicks))),
        fps: snap.sequence.frameRate.fps,
        width: Math.max(1, snap.sequence.width),
        height: Math.max(1, snap.sequence.height),
        playheadSec: Math.max(0, ticksToSeconds(BigInt(snap.playheadTicks))),
        inOut: snap.inOut.isSet
          ? {
              inSec: ticksToSeconds(BigInt(snap.inOut.in)),
              outSec: ticksToSeconds(BigInt(snap.inOut.out)),
            }
          : null,
        markerCount: snap.markers?.length ?? 0,
        tracks,
        ...(includeClips ? { clips: allClips.slice(offset, offset + limit) } : {}),
        totalClips: allClips.length,
      });
    }

    case 'get_transcript': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const tr = await captions.getTranscript(seqId);
      if (!tr) return mcpToolError('NO_TRANSCRIPT', `No saved transcript for sequence ${seqId}.`);
      const detail = (args['detail'] as 'text' | 'segments' | 'words' | undefined) ?? 'segments';
      const limit = Number(args['limit'] ?? 200);
      const offset = Number(args['offset'] ?? 0);
      const range = args['range'] as { startSec?: number; endSec?: number } | undefined;
      const fromSec = range?.startSec;
      const toSec = range?.endSec;

      if (detail === 'text') {
        const filtered = tr.segments.filter(
          (seg) => (fromSec === undefined || seg.end >= fromSec) && (toSec === undefined || seg.start <= toSec),
        );
        const text = filtered.map((s) => s.text).join(' ');
        return okJson({
          transcriptId: `tr_${seqId}`,
          language: tr.language,
          durationSec: Math.max(0, tr.durationSec),
          detail: 'text',
          text,
          total: filtered.length,
        });
      }

      if (detail === 'words') {
        const filteredWords = tr.words.filter(
          (w) => (fromSec === undefined || w.end >= fromSec) && (toSec === undefined || w.start <= toSec),
        );
        const page = filteredWords.slice(offset, offset + limit);
        return okJson({
          transcriptId: `tr_${seqId}`,
          language: tr.language,
          durationSec: Math.max(0, tr.durationSec),
          detail: 'words',
          words: page,
          total: filteredWords.length,
        });
      }

      const filtered = tr.segments.filter(
        (seg) => (fromSec === undefined || seg.end >= fromSec) && (toSec === undefined || seg.start <= toSec),
      );
      const page = filtered.slice(offset, offset + limit).map((seg, idx) => ({
        index: offset + idx,
        start: seg.start,
        end: seg.end,
        text: seg.text,
      }));
      return okJson({
        transcriptId: `tr_${seqId}`,
        language: tr.language,
        durationSec: Math.max(0, tr.durationSec),
        detail: 'segments',
        segments: page,
        total: filtered.length,
      });
    }

    case 'list_caption_sets': {
      const seqId = args['sequenceId'] as string | undefined;
      const limit = Number(args['limit'] ?? 200);
      const offset = Number(args['offset'] ?? 0);
      const sets = await captions.listSets(seqId);
      const page = sets.slice(offset, offset + limit);
      return okJson({
        captionSets: page.map((s) => ({
          id: s.id,
          name: s.name,
          language: s.language,
          target: s.target,
          segmentCount: s.segments.length,
          revision: s.revision,
          rendered: Boolean(s.render),
        })),
        total: sets.length,
      });
    }

    case 'get_caption_set': {
      const id = String(args['captionSetId'] ?? '');
      const set = await captions.getSet(id);
      if (!set) return mcpToolError('NOT_FOUND', `Caption set "${id}" not found.`);
      const includeWords = Boolean(args['includeWords']);
      const limit = Number(args['limit'] ?? 200);
      const offset = Number(args['offset'] ?? 0);
      const page = set.segments.slice(offset, offset + limit).map((seg) => ({
        id: seg.id,
        start: seg.start,
        end: seg.end,
        text: seg.text,
        ...(seg.speaker ? { speaker: seg.speaker } : {}),
        ...(seg.style ? { style: seg.style } : {}),
        ...(includeWords && seg.words ? { words: seg.words } : {}),
      }));
      return okJson({
        id: set.id,
        name: set.name,
        sequenceId: set.sequenceId,
        language: set.language,
        target: set.target,
        revision: set.revision,
        style: set.style,
        format: set.captionFormat,
        segments: page,
        total: set.segments.length,
      });
    }

    case 'list_markers': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const range = args['range'] as { startSec?: number; endSec?: number } | undefined;
      const limit = Number(args['limit'] ?? 200);
      const offset = Number(args['offset'] ?? 0);
      const markers = await host.call('marker.list', { sequenceId: seqId });
      const mapped = markers
        .map((m) => {
          const timeSec = Math.max(0, ticksToSeconds(BigInt(m.startTicks)));
          const endSec = Math.max(timeSec, ticksToSeconds(BigInt(m.endTicks)));
          return {
            guid: m.guid,
            timeSec,
            durationSec: Math.max(0, endSec - timeSec),
            name: m.name,
            comment: m.comments,
            color: MARKER_COLOR_NAMES[m.colorIndex] ?? 'orange',
          };
        })
        .filter(
          (m) =>
            (range?.startSec === undefined || m.timeSec + m.durationSec >= range.startSec) &&
            (range?.endSec === undefined || m.timeSec <= range.endSec),
        );
      return okJson({
        markers: mapped.slice(offset, offset + limit),
        total: mapped.length,
      });
    }

    case 'list_commands': {
      const query = String(args['query'] ?? '').trim().toLowerCase();
      const category = String(args['category'] ?? '').trim().toLowerCase();
      const limit = Number(args['limit'] ?? 200);
      const offset = Number(args['offset'] ?? 0);
      const all = deps.listCommands();
      const filtered = all.filter((c) => {
        if (category && c.category.toLowerCase() !== category) return false;
        if (query && !c.id.toLowerCase().includes(query) && !c.title.toLowerCase().includes(query)) {
          return false;
        }
        return true;
      });
      const page = filtered.slice(offset, offset + limit).map((c) => ({
        id: c.id,
        title: c.title,
        category: c.category,
        destructive: c.destructive,
      }));
      return okJson({
        commands: page,
        total: filtered.length,
      });
    }

    case 'get_job': {
      const jobId = String(args['jobId'] ?? '');
      const job = deps.getJob(jobId);
      if (!job) return mcpToolError('NOT_FOUND', `Job "${jobId}" not found.`);
      return okJson({
        jobId: job.jobId,
        kind: job.tool,
        state: job.status,
        progress: job.progress,
        ...(job.stage ? { stage: job.stage } : {}),
        result: job.result?.structuredContent ?? null,
        error: job.error ? { message: job.error } : null,
      });
    }

    case 'get_frame': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      if (active && active.sequenceId !== seqId) {
        await host.call('sequence.open', { sequenceId: seqId });
      }
      const snap = await host.call('sequence.snapshot', { sequenceId: seqId });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const timeSec = Math.max(
        0,
        typeof args['timeSec'] === 'number'
          ? args['timeSec']
          : ticksToSeconds(BigInt(snap.playheadTicks)),
      );
      const outPath = fs.join(paths.cacheDir, `mcp-frame-${Date.now()}.png`);
      await fs.mkdir(paths.cacheDir);
      const ticks = secondsToTicks(timeSec, fr, 'nearest').toString();
      const exported = await host.call('sequence.exportFramePng', { ticks, path: outPath });
      let base64 = '';
      try {
        const bytes = await fs.readBinary(exported.path);
        base64 = bytesToBase64(bytes);
      } catch {
        base64 = '';
      } finally {
        await fs.remove(exported.path).catch(() => {});
      }
      const payload = {
        timeSec,
        width: Math.max(1, exported.width),
        height: Math.max(1, exported.height),
        mimeType: 'image/png' as const,
      };
      return {
        content: [
          { type: 'text', text: JSON.stringify(payload) },
          ...(base64 ? [{ type: 'image' as const, data: base64, mimeType: 'image/png' }] : []),
        ],
        structuredContent: payload,
      };
    }

    default:
      return null;
  }
}
