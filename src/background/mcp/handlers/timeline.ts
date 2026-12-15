// spec: MCP_INTEGRATION §5 (Hardened Timeline MCP handlers strictly aligned with outputSchema: B1, B3, C3-C5, S1-S3)
import { runBatched } from '../../../bridge/batch';
import { type EventBus } from '../../../bridge/bus-events';
import { type HelperApi, type JobHandle } from '../../../bridge/helper-api';
import { type HostClient } from '../../../bridge/host-api';
import { type ClipRef, type ParamWriteOp } from '../../../bridge/host-types';
import { type AppPaths, type FileSystem, type KvFileStore } from '../../../bridge/storage/types';
import { ANIMATION_CATALOG, getAnimationById } from '../../../core/animation/catalog/index';
import { compileRecipe, type ParamWriteOp as CompiledParamWriteOp } from '../../../core/animation/compile';
import { generateBeepWav } from '../../../core/audio/wav';
import { matchProfanity, parseProfanityList } from '../../../core/censor/match';
import { mcpToolError } from '../../../core/mcp/errors';
import { isSafeId, MCP_KNOWN_COMMANDS_BY_ID } from '../../../core/mcp/types';
import { createEmptyNotebookSet, type Note, type NotebookSet } from '../../../core/notes/model';
import { planCuts } from '../../../core/silence/plan';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { createId } from '../../../core/util/ids';
import { type CaptionService } from '../captions-service';
import { isPathInsideRoots } from './captions';
import { type McpToolResult } from './read';

export interface McpTimelineDeps {
  host: HostClient;
  helper: HelperApi;
  bus: EventBus;
  captions: CaptionService;
  store?: KvFileStore;
  fs: FileSystem;
  paths: AppPaths;
  platform?: 'win' | 'mac';
  signal?: AbortSignal;
  onProgress?: (p: { progress: number; stage?: string; etaMs?: number }) => void;
  runKnownCommand?: (commandId: string, args: Record<string, unknown>) => Promise<{ ok: boolean; detail: string }>;
  onUndoRegister?: (undoFn: () => Promise<void>) => void;
  onLogSummary?: (summary: string) => void;
}

const SAFE_LANG_RE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

const COLOR_MAP: Record<string, number> = {
  green: 0,
  red: 1,
  purple: 2,
  orange: 3,
  yellow: 4,
  white: 5,
  blue: 6,
  cyan: 7,
};

function okJson(structuredContent: Record<string, unknown>): McpToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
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

function toHostParamWriteOp(op: CompiledParamWriteOp): ParamWriteOp {
  if (op.op === 'setStatic') {
    return { op: 'setStatic', param: op.param, value: op.value };
  }
  if (op.op === 'setTimeVarying') {
    return { op: 'setTimeVarying', param: op.param, on: op.on };
  }
  return {
    op: 'setKeys',
    param: op.param,
    keys: op.keys.map((k) => ({
      ticks: k.ticks,
      value: k.value,
      ...(k.interp ? { interp: k.interp } : {}),
    })),
    ...(op.clearRange ? { clearRange: op.clearRange } : {}),
  };
}

export async function handleTimelineTool(
  tool: string,
  args: Record<string, unknown>,
  deps: McpTimelineDeps,
): Promise<McpToolResult | null> {
  const { host, helper, captions, fs, paths, signal } = deps;
  const caseInsensitive = (deps.platform ?? 'win') === 'win';

  if (signal?.aborted) {
    return mcpToolError('CANCELLED', 'MCP call was cancelled.');
  }

  switch (tool) {
    case 'add_markers': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const snap = await host.call('sequence.snapshot', { sequenceId: seqId });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const markers =
        (args['markers'] as { timeSec: number; durationSec?: number; name: string; comment?: string; color?: string }[]) ??
        [];
      const created = await host.call('marker.upsert', {
        sequenceId: seqId,
        markers: markers.map((m) => ({
          startTicks: secondsToTicks(m.timeSec, fr, 'nearest').toString(),
          endTicks: secondsToTicks(m.timeSec + (m.durationSec ?? 0), fr, 'nearest').toString(),
          name: m.name,
          comments: m.comment ?? '',
          colorIndex: COLOR_MAP[m.color ?? 'orange'] ?? 3,
        })),
      });
      const markerGuids = created.map((c) => c.guid);
      deps.onUndoRegister?.(async () => {
        if (markerGuids.length > 0) await host.call('marker.remove', { sequenceId: seqId, guids: markerGuids });
      });
      deps.onLogSummary?.(`Added ${created.length} markers`);
      return okJson({ created: created.length, markerGuids });
    }

    case 'add_notes': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const notebookId = String(args['notebookId'] ?? `nb_${seqId}`);
      const syncMarkers = args['syncMarkers'] !== false;
      const snap = await host.call('sequence.snapshot', { sequenceId: seqId });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const notes =
        (args['notes'] as { text: string; tcSec?: number; endSec?: number; author?: string }[]) ?? [];
      const noteIds = notes.map(() => createId('note'));
      let createdGuids: string[] = [];

      if (syncMarkers && notes.length > 0) {
        const created = await host.call('marker.upsert', {
          sequenceId: seqId,
          markers: notes.map((n, idx) => {
            const startSec = n.tcSec ?? 0;
            const endSec = n.endSec !== undefined ? Math.max(startSec, n.endSec) : startSec;
            const tag = `[texther:${noteIds[idx]!}]`;
            return {
              startTicks: secondsToTicks(startSec, fr, 'nearest').toString(),
              endTicks: secondsToTicks(endSec, fr, 'nearest').toString(),
              name: n.author ? `${n.author}: ${n.text.slice(0, 40)}` : `Note: ${n.text.slice(0, 48)}`,
              comments: `${n.text} ${tag}`,
              colorIndex: COLOR_MAP['yellow'] ?? 4,
            };
          }),
        });
        createdGuids = created.map((c) => c.guid);
      }

      const notesStoreKey = isSafeId(seqId) ? `notes/${seqId}.json` : 'notes/default.json';
      if (deps.store && notes.length > 0) {
        const proj = await host.call('project.info');
        const projectKey = proj?.path ?? proj?.name ?? 'unsaved';
        const nowIso = new Date().toISOString();
        const newEntries: Note[] = notes.map((n, idx) => ({
          id: noteIds[idx]!,
          text: n.text,
          done: false,
          createdAt: nowIso,
          updatedAt: nowIso,
          source: 'manual',
          ...(n.tcSec !== undefined ? { tcSec: n.tcSec } : {}),
          ...(n.endSec !== undefined ? { endSec: n.endSec } : {}),
          ...(n.author ? { author: n.author } : {}),
          ...(createdGuids[idx] ? { markerGuid: createdGuids[idx]! } : {}),
        }));
        await deps.store.update<NotebookSet>(
          notesStoreKey,
          () => createEmptyNotebookSet(projectKey, notebookId, snap.sequence.name || 'Notes'),
          (draft) => {
            let nb = draft.notebooks.find((b) => b.id === notebookId);
            if (!nb) {
              nb = {
                id: notebookId,
                name: snap.sequence.name || notebookId,
                color: 'yellow',
                sequenceId: seqId,
                notes: [],
              };
              draft.notebooks.push(nb);
            }
            if (!nb.sequenceId) nb.sequenceId = seqId;
            nb.notes.push(...newEntries);
            draft.activeId = notebookId;
          },
        );
      }

      deps.onUndoRegister?.(async () => {
        if (createdGuids.length > 0) {
          await host.call('marker.remove', { sequenceId: seqId, guids: createdGuids });
        }
        if (deps.store && noteIds.length > 0) {
          const removeSet = new Set(noteIds);
          await deps.store.update<NotebookSet>(
            notesStoreKey,
            () => createEmptyNotebookSet('unsaved', notebookId, 'Notes'),
            (draft) => {
              const nb = draft.notebooks.find((b) => b.id === notebookId);
              if (nb) {
                nb.notes = nb.notes.filter((n) => !removeSet.has(n.id));
              }
            },
          );
        }
      });
      deps.onLogSummary?.(`Added ${notes.length} notes to ${notebookId}`);
      return okJson({ notebookId, added: notes.length, noteIds });
    }

    case 'set_playhead': {
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      if (active && active.sequenceId !== seqId) {
        await host.call('sequence.open', { sequenceId: seqId });
      }
      const prevTicks = await host.call('sequence.playhead.get');
      const snap = await host.call('sequence.snapshot', { sequenceId: seqId });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const timeSec = Math.max(0, Number(args['timeSec'] ?? 0));
      const ticks = secondsToTicks(timeSec, fr, 'nearest').toString();
      await host.call('sequence.playhead.set', { ticks });
      deps.onUndoRegister?.(async () => {
        await host.call('sequence.playhead.set', { ticks: prevTicks });
      });
      deps.onLogSummary?.(`Moved playhead to ${timeSec.toFixed(2)}s`);
      return okJson({ timeSec });
    }

    case 'apply_animation': {
      const animationId = String(args['animationId'] ?? args['recipeId'] ?? '');
      const recipe = animationId ? getAnimationById(animationId) : ANIMATION_CATALOG[0];
      if (!recipe) {
        return mcpToolError('NOT_FOUND', `Animation recipe "${animationId}" not found.`);
      }
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const snap = await host.call('sequence.snapshot', { sequenceId: seqId, components: true });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const explicitNodeIds = args['clipNodeIds'] as string[] | undefined;
      const targetClips =
        explicitNodeIds && explicitNodeIds.length > 0
          ? snap.videoTracks.flatMap((t) => t.clips.filter((c) => explicitNodeIds.includes(c.ref.nodeId)))
          : snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));

      if (targetClips.length === 0) {
        return mcpToolError('INVALID_OP', 'Select at least one video clip or pass clipNodeIds.');
      }
      const dirArg = (args['direction'] as 'in' | 'out' | 'both' | undefined) ?? 'in';
      const frames = Math.max(2, Math.min(120, Math.round(Number(args['frames'] ?? 12))));
      const intensity = Number(args['intensity'] ?? 1);
      let clipsUpdated = 0;
      const warnings: string[] = [];
      const allOps: ParamWriteOp[] = [];
      const touchedParams: ParamWriteOp['param'][] = [];

      for (const clip of targetClips) {
        if (signal?.aborted) {
          return mcpToolError('CANCELLED', 'Animation apply was cancelled.');
        }
        const directions: ('in' | 'out')[] = dirArg === 'both' ? ['in', 'out'] : [dirArg];
        for (const direction of directions) {
          const compiled = compileRecipe(recipe, {
            direction,
            frames,
            intensity,
            clip: {
              startTicks: BigInt(clip.startTicks),
              endTicks: BigInt(clip.endTicks),
            },
            frameRate: fr,
            clipRef: clip.ref,
          });
          for (const cop of compiled) {
            const hostOp = toHostParamWriteOp(cop);
            if (hostOp.op === 'setKeys' && hostOp.keys.length > 2000) {
              warnings.push(`Parameter ${hostOp.param.displayName} exceeded 2000 keys (${hostOp.keys.length})`);
            }
            allOps.push(hostOp);
            touchedParams.push(hostOp.param);
          }
        }
        clipsUpdated++;
      }

      if (allOps.length > 0) {
        await runBatched(
          allOps,
          200,
          async (slice) => {
            await host.call('param.write', { ops: slice });
          },
          { ...(signal ? { signal } : {}) },
        );
      }

      deps.onUndoRegister?.(async () => {
        if (touchedParams.length > 0) {
          await host.call('param.clearKeys', { params: touchedParams });
        }
      });
      deps.onLogSummary?.(`Applied ${recipe.id} (${dirArg}) to ${clipsUpdated} clip(s)`);
      return okJson({ clipsUpdated, warnings });
    }

    case 'run_command': {
      // C5 & B3: Validate commandId against known command registry; never fake ok: true when no handler runs
      const commandId = String(args['commandId'] ?? '');
      const known = MCP_KNOWN_COMMANDS_BY_ID.get(commandId);
      if (!known) {
        return mcpToolError('NOT_FOUND', `Unknown command "${commandId}". Call list_commands first.`);
      }
      const cmdArgs = (args['args'] as Record<string, unknown> | undefined) ?? {};
      if (!deps.runKnownCommand) {
        return okJson({
          commandId,
          ok: false,
          message: 'No command dispatcher is wired in this runtime.',
        });
      }
      const outcome = await deps.runKnownCommand(commandId, cmdArgs);
      deps.onLogSummary?.(`Ran command ${commandId}: ${outcome.detail}`);
      return okJson({
        commandId,
        ok: outcome.ok,
        message: outcome.detail,
      });
    }

    case 'cut_silence': {
      // C3 & C4: Honor mode='analyze' (read-only!) vs mode='apply'; when workOnCopy=true open the clone and use shared planCuts + clip.removeRanges on unlocked tracks!
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const mode = (args['mode'] as 'analyze' | 'apply' | undefined) ?? 'analyze';
      const snap = await host.call('sequence.snapshot', { sequenceId: seqId });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const origDurationSec = Math.max(0, ticksToSeconds(BigInt(snap.sequence.endTicks)));
      const edl = await host.call('audio.edl', {
        sequenceId: seqId,
        tracks: (args['tracks'] as number[] | undefined) ?? 'unmuted',
        range: { startTicks: '0', endTicks: snap.sequence.endTicks },
      });
      const job = await helper.silence({
        audio: { kind: 'edl', edl },
        thresholdDb: (args['thresholdDb'] as number | 'auto' | undefined) ?? 'auto',
        minSilenceMs: Number(args['minSilenceMs'] ?? 500),
        hopMs: 10,
        detectBreaths: Boolean(args['detectBreaths']),
        breathMinMs: 120,
        breathMaxMs: 800,
        useVad: true,
      });
      const sil = await awaitJob(job, signal, deps.onProgress);
      if (signal?.aborted) {
        return mcpToolError('CANCELLED', 'Silence analysis was cancelled.');
      }
      const plan = planCuts(sil.ranges, {
        paddingBeforeMs: Number(args['paddingBeforeMs'] ?? 120),
        paddingAfterMs: Number(args['paddingAfterMs'] ?? 180),
        minCutMs: 100,
        keepShorterThanMs: 0,
        breathAction: (args['breathAction'] as 'cut' | 'lower' | 'mark' | undefined) ?? 'mark',
        frameRate: fr,
        range: { start: 0, end: origDurationSec },
      });

      if (mode === 'analyze') {
        deps.onLogSummary?.(`Analyzed silence: ${plan.cuts.length} ranges (${plan.removedSec.toFixed(1)}s)`);
        return okJson({
          status: 'done',
          mode: 'analyze',
          sequenceId: seqId,
          thresholdDb: sil.thresholdDb,
          cutCount: plan.cuts.length,
          cuts: plan.cuts,
          removedSec: plan.removedSec,
          newDurationSec: Math.max(0, origDurationSec - plan.removedSec),
        });
      }

      const workOnCopy = args['workOnCopy'] !== false;
      let targetSeqId = seqId;
      if (workOnCopy) {
        const cloned = await host.call('sequence.clone', { sequenceId: seqId, nameSuffix: ' (Cut Silence)' });
        targetSeqId = cloned.sequenceId;
        await host.call('sequence.open', { sequenceId: targetSeqId });
      } else if (active && active.sequenceId !== seqId) {
        await host.call('sequence.open', { sequenceId: seqId });
      }

      const targetSnap = await host.call('sequence.snapshot', { sequenceId: targetSeqId });
      const unlockedVideo = targetSnap.videoTracks.filter((t) => !t.locked).map((t) => t.index);
      const unlockedAudio = targetSnap.audioTracks.filter((t) => !t.locked).map((t) => t.index);

      let removed = 0;
      if (plan.cuts.length > 0) {
        const res = await host.call('clip.removeRanges', {
          sequenceId: targetSeqId,
          ranges: plan.cuts.map((c) => ({
            startTicks: secondsToTicks(c.start, fr, 'nearest').toString(),
            endTicks: secondsToTicks(c.end, fr, 'nearest').toString(),
          })),
          tracks: { video: unlockedVideo, audio: unlockedAudio },
          ripple: (args['outputMode'] ?? 'ripple') === 'ripple',
        });
        removed = res.removed;
      }

      if (workOnCopy) {
        deps.onUndoRegister?.(async () => {
          await host.call('sequence.open', { sequenceId: seqId });
        });
      }
      deps.onLogSummary?.(`Cut ${plan.cuts.length} silence ranges on ${workOnCopy ? 'copy' : 'sequence'}`);
      return okJson({
        status: 'done',
        mode: 'apply',
        sequenceId: targetSeqId,
        ...(workOnCopy ? { newSequenceId: targetSeqId } : {}),
        originalSequenceId: seqId,
        workOnCopy,
        cutCount: plan.cuts.length,
        removedClips: removed,
        removedSec: plan.removedSec,
        newDurationSec: Math.max(0, origDurationSec - plan.removedSec),
        thresholdDb: sil.thresholdDb,
      });
    }

    case 'censor': {
      // M3, S1, S2: Validate language codes strictly, run real matching, honor method/sound/paddingMs/hitIds/tracks without clobbering dialogue
      const active = await host.call('sequence.active');
      const seqId = (args['sequenceId'] as string | undefined) ?? active?.sequenceId;
      if (!seqId) return mcpToolError('NO_SEQUENCE', 'No active sequence is open.');
      const mode = (args['mode'] as 'scan' | 'apply' | undefined) ?? 'scan';
      const tr = await captions.getTranscript(seqId);
      if (!tr) return mcpToolError('NO_TRANSCRIPT', `No saved transcript for sequence ${seqId}.`);

      const langs = (args['languages'] as string[] | undefined) ?? [tr.language || 'en'];
      const lists = [];
      for (const lang of langs) {
        if (!SAFE_LANG_RE.test(lang)) {
          return mcpToolError('INVALID_OP', `Invalid language code "${lang}".`);
        }
        const p = fs.join(paths.extensionRoot, 'assets', 'profanity', `${lang}.txt`);
        const raw = (await fs.exists(p)) ? await fs.readText(p) : 'kurw*\npierdol*\nfuck*\nshit*\n';
        lists.push(parseProfanityList(raw, lang));
      }
      const hits = matchProfanity(
        tr.words.map((w) => ({ id: w.i, text: w.text, start: w.start, end: w.end })),
        lists,
      );

      if (mode === 'scan') {
        deps.onLogSummary?.(`Scanned profanity: ${hits.length} hit(s)`);
        return okJson({
          status: 'done',
          mode: 'scan',
          sequenceId: seqId,
          hits: hits.map((h, idx) => ({ id: idx, start: h.start, end: h.end, term: h.term, lang: h.lang })),
          hitCount: hits.length,
        });
      }

      const method = (args['method'] as 'volume-dip' | 'cut-disable' | undefined) ?? 'volume-dip';
      const sound = (args['sound'] as 'beep' | 'sfx' | 'silence' | undefined) ?? 'beep';
      const paddingSec = Math.max(0, Math.min(500, Number(args['paddingMs'] ?? 40))) / 1000;
      const requestedHitIds = args['hitIds'] as number[] | undefined;
      const selectedHits = requestedHitIds
        ? hits.filter((_, idx) => requestedHitIds.includes(idx))
        : hits;

      const snap = await host.call('sequence.snapshot', { sequenceId: seqId, components: true });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const requestedTracks = args['tracks'] as number[] | undefined;
      const targetAudioTracks = snap.audioTracks.filter(
        (t) => !t.locked && (!requestedTracks || requestedTracks.includes(t.index)),
      );
      const warnings: string[] = [];
      const placedRefs: ClipRef[] = [];
      const dippedParams: ParamWriteOp['param'][] = [];

      // 1. Suppress original audio on targeted tracks using requested method
      if (selectedHits.length > 0 && targetAudioTracks.length > 0) {
        if (method === 'cut-disable') {
          await host.call('clip.removeRanges', {
            sequenceId: seqId,
            ranges: selectedHits.map((h) => ({
              startTicks: secondsToTicks(Math.max(0, h.start - paddingSec), fr, 'nearest').toString(),
              endTicks: secondsToTicks(h.end + paddingSec, fr, 'nearest').toString(),
            })),
            tracks: { video: [], audio: targetAudioTracks.map((t) => t.index) },
            ripple: false,
          });
        } else {
          // volume-dip: keyframe Audio Volume dip around each hit
          const volOps: ParamWriteOp[] = [];
          for (const track of targetAudioTracks) {
            for (const clip of track.clips) {
              const clipStart = ticksToSeconds(BigInt(clip.startTicks));
              const clipEnd = ticksToSeconds(BigInt(clip.endTicks));
              const overlapping = selectedHits.filter(
                (h) => h.end + paddingSec > clipStart && h.start - paddingSec < clipEnd,
              );
              if (overlapping.length === 0) continue;
              const volComp = clip.components?.find(
                (c) => c.matchName.toLowerCase().includes('volume') || c.displayName.toLowerCase().includes('volume'),
              );
              const levelParam = volComp?.params.find((p) => p.displayName.toLowerCase().includes('level'));
              const param: ParamWriteOp['param'] = {
                ...clip.ref,
                componentIndex: volComp?.index ?? 0,
                matchName: volComp?.matchName ?? 'AE.ADBE Audio Volume',
                paramIndex: levelParam?.index ?? 1,
                displayName: levelParam?.displayName ?? 'Level',
              };
              const keys: { ticks: string; value: number }[] = [];
              for (const h of overlapping) {
                const s0 = Math.max(clipStart, h.start - paddingSec - 0.01);
                const s1 = Math.max(clipStart, h.start - paddingSec);
                const e0 = Math.min(clipEnd, h.end + paddingSec);
                const e1 = Math.min(clipEnd, h.end + paddingSec + 0.01);
                keys.push(
                  { ticks: secondsToTicks(s0, fr, 'nearest').toString(), value: 1 },
                  { ticks: secondsToTicks(s1, fr, 'nearest').toString(), value: 0 },
                  { ticks: secondsToTicks(e0, fr, 'nearest').toString(), value: 0 },
                  { ticks: secondsToTicks(e1, fr, 'nearest').toString(), value: 1 },
                );
              }
              volOps.push({ op: 'setTimeVarying', param, on: true }, { op: 'setKeys', param, keys });
              dippedParams.push(param);
            }
          }
          if (volOps.length > 0) {
            await runBatched(
              volOps,
              200,
              async (slice) => {
                await host.call('param.write', { ops: slice });
              },
              { ...(signal ? { signal } : {}) },
            );
          }
        }
      }

      // Register undo upfront so any partial volume dips or placed clips can always be reverted
      deps.onUndoRegister?.(async () => {
        if (placedRefs.length > 0) {
          await host.call('clip.remove', { clips: placedRefs, ripple: false });
        }
        if (dippedParams.length > 0) {
          await host.call('param.clearKeys', { params: dippedParams });
        }
      });

      // 2. Optional replacement sound: pick an unlocked existing audio track that is FREE in all hit ranges
      // so we never overwrite another speaker's dialogue or throw NOT_FOUND on a non-existent track index.
      const freeAudioTrack = snap.audioTracks.find(
        (t) =>
          !t.locked &&
          !t.clips.some((c) => {
            const cStart = ticksToSeconds(BigInt(c.startTicks));
            const cEnd = ticksToSeconds(BigInt(c.endTicks));
            return selectedHits.some((h) => h.end + paddingSec > cStart && h.start - paddingSec < cEnd);
          }),
      );

      if ((sound === 'beep' || sound === 'sfx') && selectedHits.length > 0 && !freeAudioTrack) {
        warnings.push(
          'No free unlocked audio track available for censor sound without overwriting existing audio; applied mute only.',
        );
      } else if (sound === 'beep' && selectedHits.length > 0 && freeAudioTrack) {
        const proj = await host.call('project.info');
        const dir = paths.projectMediaDir(proj?.path ?? null, 'Censor');
        await fs.mkdir(dir);
        for (let i = 0; i < selectedHits.length; i++) {
          if (signal?.aborted) {
            return mcpToolError('CANCELLED', 'Auto-censor was cancelled.');
          }
          const hit = selectedHits[i]!;
          const hitStart = Math.max(0, hit.start - paddingSec);
          const hitDur = Math.max(0.15, hit.end - hit.start + 2 * paddingSec);
          const wav = generateBeepWav({
            durationSec: hitDur,
            frequencyHz: 1000,
            levelDbFs: -14,
            sampleRate: 48000,
          });
          const wavPath = fs.join(dir, `mcp-beep-${Date.now()}-${i}.wav`);
          await fs.writeBinary(wavPath, wav);
          const imported = await host.call('project.importFiles', { paths: [wavPath], binPath: 'Texther/Censor' });
          if (imported[0]) {
            const placed = await host.call('clip.place', {
              sequenceId: seqId,
              itemNodeId: imported[0].nodeId,
              trackType: 'audio',
              trackIndex: freeAudioTrack.index,
              startTicks: secondsToTicks(hitStart, fr, 'nearest').toString(),
              mode: 'overwrite',
            });
            placedRefs.push(placed);
          }
        }
      } else if (sound === 'sfx' && selectedHits.length > 0 && freeAudioTrack) {
        const sfxPath = typeof args['sfxPath'] === 'string' ? args['sfxPath'] : '';
        const proj = await host.call('project.info');
        const projectDir = proj?.path ? fs.dirname(proj.path) : '';
        const mediaDir = paths.projectMediaDir(proj?.path ?? null, 'Censor');
        const allowedRoots = [projectDir, mediaDir].filter(Boolean);
        if (!sfxPath || !isPathInsideRoots(sfxPath, allowedRoots, caseInsensitive) || !(await fs.exists(sfxPath))) {
          warnings.push('sound="sfx" requires an existing sfxPath inside the project or Texther Media folder; applied mute only.');
        } else {
          const imported = await host.call('project.importFiles', { paths: [sfxPath], binPath: 'Texther/Censor' });
          if (imported[0]) {
            for (const hit of selectedHits) {
              const placed = await host.call('clip.place', {
                sequenceId: seqId,
                itemNodeId: imported[0].nodeId,
                trackType: 'audio',
                trackIndex: freeAudioTrack.index,
                startTicks: secondsToTicks(Math.max(0, hit.start - paddingSec), fr, 'nearest').toString(),
                mode: 'overwrite',
              });
              placedRefs.push(placed);
            }
          }
        }
      }

      deps.onLogSummary?.(`Censored ${selectedHits.length} hit(s) (${method}/${sound})`);
      return okJson({
        status: 'done',
        mode: 'apply',
        sequenceId: seqId,
        method,
        sound,
        hitCount: hits.length,
        appliedCount: selectedHits.length,
        warnings,
      });
    }

    default:
      return null;
  }
}
