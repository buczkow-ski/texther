// spec: FEATURES §2, §2.9, MCP_INTEGRATION §6 (Transcribe & Caption Editor controller)
import { createCaptionService } from '../../../background/mcp/captions-service';
import { wireTranscriptToCore } from '../../../background/mcp/handlers/captions';
import { type ClipRef, type ProjectItemRef } from '../../../bridge/host-types';
import { REELS_STYLE_PRESETS } from '../../../core/captions/data/reels-styles';
import {
  createCaptionSet,
  type CaptionSet,
  type RenderState,
} from '../../../core/captionset/model';
import { applyOps, type CaptionOp } from '../../../core/captionset/ops';
import { snapshotSegment } from '../../../core/captionset/render-plan';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { DEFAULT_CAPTION_FORMAT } from '../../../core/transcript/schema';
import { segmentCaptions } from '../../../core/transcript/segment';
import { writeSrt } from '../../../core/transcript/srt';
import { createId } from '../../../core/util/ids';
import {
  computeAudioEdlSignature,
  findEmptyCaptionTrack,
  REELS_IMPORT_BATCH_SIZE,
  type TranscriptMeta,
} from '../text-animate/controller';
import { renderCaptionCardPngBytes } from '../text-animate/raster-renderer';
import { type ToolContext } from '../types';
import {
  createInitialTranscribeState,
  reduceTranscribeState,
  type TranscribeAction,
  type TranscribeState,
} from './state';

export interface TranscribeController {
  getState(): TranscribeState;
  dispatch(action: TranscribeAction): void;
  setGlossaryInPlace(glossary: string): void;
  setDraftEditInPlace(segmentId: string, text: string): void;
  subscribe(fn: () => void): () => void;
  refreshSets(): Promise<void>;
  runTranscribe(): Promise<CaptionSet | null>;
  saveDraftsAndRender(): Promise<boolean>;
  destroy(): void;
}

function matchBatchImported(
  slice: readonly { filename: string }[],
  imported: readonly ProjectItemRef[],
): (ProjectItemRef | undefined)[] {
  const out: (ProjectItemRef | undefined)[] = new Array(slice.length);
  const used = new Set<number>();

  for (let i = 0; i < slice.length; i++) {
    const want = slice[i]!.filename.toLowerCase();
    const idx = imported.findIndex(
      (item, j) => !used.has(j) && item.treePath.replace(/\\/g, '/').toLowerCase().endsWith(want),
    );
    if (idx >= 0) {
      used.add(idx);
      out[i] = imported[idx];
    }
  }
  for (let i = 0; i < slice.length; i++) {
    if (out[i]) continue;
    if (i < imported.length && !used.has(i)) {
      used.add(i);
      out[i] = imported[i];
    } else {
      const nextFree = imported.findIndex((_, j) => !used.has(j));
      if (nextFree >= 0) {
        used.add(nextFree);
        out[i] = imported[nextFree];
      }
    }
  }
  return out;
}

export function createTranscribeController(ctx: ToolContext): TranscribeController {
  let state = createInitialTranscribeState({
    canCreateCaptionTrack: Boolean(ctx.caps.captionsCreate),
  });
  let running = false;
  const listeners = new Set<() => void>();
  const service = createCaptionService({
    store: ctx.store,
    host: ctx.host,
    fs: ctx.fs,
    paths: ctx.paths,
    bus: ctx.bus,
  });

  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: TranscribeAction): void => {
    state = reduceTranscribeState(state, action);
    notify();
  };

  const setGlossaryInPlace = (glossary: string): void => {
    state = reduceTranscribeState(state, { type: 'setGlossary', glossary });
  };

  const setDraftEditInPlace = (segmentId: string, text: string): void => {
    state = reduceTranscribeState(state, { type: 'setDraftEdit', segmentId, text });
  };

  const ensureHelperReady = async (): Promise<void> => {
    if (ctx.helper.status().state === 'ready') return;
    try {
      await ctx.helper.models();
    } catch {
      await ctx.helper.start();
    }
  };

  const refreshSets = async (): Promise<void> => {
    const sets = await service.listSets();
    dispatch({ type: 'setCaptionSets', sets });
  };

  const unsubBus = ctx.bus.on('com.texther.captionset.changed', (ev) => {
    if (ev.captionSetId === state.activeSetId && Object.keys(state.draftEdits).length > 0) {
      dispatch({
        type: 'setExternalBanner',
        banner: { revision: ev.revision, ...(ev.byClient ? { byClient: ev.byClient } : {}) },
      });
    } else {
      void refreshSets().catch(() => {});
    }
  });

  const runTranscribe = async (): Promise<CaptionSet | null> => {
    if (running) return null;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(ctx.i18n.t('transcribe.run'), async (signal, report) => {
        const active = await ctx.host.call('sequence.active');
        if (!active) {
          ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
          return null;
        }
        const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
        const fr = frameRateFromWire(snap.sequence.frameRate);
        const range =
          state.rangeMode === 'inout' && snap.inOut.isSet
            ? { startTicks: snap.inOut.in, endTicks: snap.inOut.out }
            : { startTicks: '0', endTicks: snap.sequence.endTicks };

        const edl = await ctx.host.call('audio.edl', {
          sequenceId: active.sequenceId,
          range,
          tracks: 'unmuted',
        });
        if (edl.clips.length === 0) {
          ctx.toast.warning(ctx.i18n.t('transcribe.title'), ctx.i18n.t('reels.noAudioClips'));
          return null;
        }

        const audioSignature = computeAudioEdlSignature(edl);
        await ensureHelperReady();
        const requestedLanguage = state.language;

        const job = await ctx.helper.transcribe({
          audio: { kind: 'edl', edl },
          model: state.model,
          language: requestedLanguage,
          task: 'transcribe',
          vad: {
            enabled: ctx.settings.all().transcription.vad,
            threshold: 0.5,
            minSpeechMs: 250,
            minSilenceMs: 200,
            speechPadMs: 30,
          },
          wordTimestamps: true,
          device: ctx.settings.all().helper.device,
          emitPartial: true,
          ...(state.glossary.trim() ? { initialPrompt: state.glossary.trim() } : {}),
        });

        const onAbort = (): void => {
          void job.cancel();
        };
        signal.addEventListener('abort', onAbort, { once: true });
        const unsubProg = job.progress$.subscribe((p) => {
          report.setProgress(p.progress, p.stage);
        });

        let wire;
        try {
          wire = await job.result;
        } finally {
          unsubProg();
          signal.removeEventListener('abort', onAbort);
        }

        if (signal.aborted) {
          ctx.toast.info(ctx.i18n.t('transcribe.title'), ctx.i18n.t('toast.cancelled'));
          return null;
        }

        const proj = await ctx.host.call('project.info');
        const projectKey = proj?.path || proj?.name || 'unsaved';
        const coreTr = wireTranscriptToCore(wire, {
          sequenceId: active.sequenceId,
          sequenceName: snap.sequence.name,
          projectKey,
          fps: fr.fps,
          dropFrame: fr.dropFrame,
        });
        await service.saveTranscript(active.sequenceId, coreTr);
        const meta: TranscriptMeta = {
          audioSignature,
          requestedLanguage,
          detectedLanguage: coreTr.language,
          updatedAt: new Date(ctx.clock.now()).toISOString(),
        };
        await ctx.store.writeJson(`transcripts/${active.sequenceId}.meta.json`, meta);

        const capSegs = segmentCaptions(
          coreTr.words,
          { ...DEFAULT_CAPTION_FORMAT, language: coreTr.language },
          [],
          fr,
        );
        const set = createCaptionSet({
          name: `${snap.sequence.name} (${coreTr.language})`,
          projectKey,
          sequenceId: active.sequenceId,
          language: coreTr.language,
          createdBy: 'user',
          createdAt: new Date(ctx.clock.now()).toISOString(),
          segments: capSegs.map((c) => ({
            id: createId('seg'),
            start: c.start,
            end: c.end,
            text: c.lines.join('\n'),
            words: coreTr.words.slice(c.firstWord, c.lastWord + 1),
          })),
        });
        await service.saveSet(set);
        const sets = await service.listSets();
        dispatch({ type: 'setCaptionSets', sets, selectId: set.id });
        ctx.toast.success(
          ctx.i18n.t('transcribe.title'),
          ctx.i18n.t('captions.count', { count: set.segments.length }),
        );
        return set;
      });
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  const saveDraftsAndRender = async (): Promise<boolean> => {
    if (running) return false;
    const activeSet = state.captionSets.find((s) => s.id === state.activeSetId);
    if (!activeSet) return false;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(ctx.i18n.t('captions.renderTimeline'), async (signal, report) => {
        let snap = await ctx.host.call('sequence.snapshot', { sequenceId: activeSet.sequenceId });
        const fr = frameRateFromWire(snap.sequence.frameRate);

        const ops: CaptionOp[] = Object.entries(state.draftEdits).map(([segmentId, text]) => ({
          op: 'set_text',
          segmentId,
          text,
        }));
        let targetSet = activeSet;
        if (ops.length > 0) {
          const applied = applyOps(activeSet, ops, {
            frameRate: fr,
            sequenceDurationSec: Math.max(1, ticksToSeconds(BigInt(snap.sequence.endTicks))),
            by: 'user',
            nowIso: new Date(ctx.clock.now()).toISOString(),
          });
          if (!applied.ok) {
            ctx.toast.error(ctx.i18n.t('captions.editorTitle'), applied.error.message);
            return false;
          }
          targetSet = await service.saveSet(applied.value.set);
        }

        if (targetSet.segments.length === 0) {
          return false;
        }

        const proj = await ctx.host.call('project.info');
        const mediaDir = ctx.paths.projectMediaDir(proj?.path || null, 'Captions');
        await ctx.fs.mkdir(mediaDir);

        const segmentSnapshots = Object.fromEntries(
          targetSet.segments.map((seg) => [seg.id, snapshotSegment(seg)]),
        );

        const useSrtTrack = Boolean(ctx.caps.captionsCreate) && state.renderFormat === 'srt';

        if (useSrtTrack) {
          const srtContent = writeSrt(
            targetSet.segments.map((seg) => ({
              id: seg.id,
              start: seg.start,
              end: seg.end,
              lines: seg.text.split(/\r?\n/),
              words: seg.words ?? [],
              ...(seg.speaker ? { speaker: seg.speaker } : {}),
            })),
          );
          const srtPath = ctx.fs.join(mediaDir, `${targetSet.id}-r${targetSet.revision}.srt`);
          await ctx.fs.writeText(srtPath, srtContent);
          const created = await ctx.host.call('captions.createTrackFromSrt', {
            srtPath,
            format: 'subtitle',
            startTicks: '0',
          });
          const nextRender: RenderState = {
            target: 'caption-track',
            trackIndex: created.trackIndex,
            segmentClips: {},
            srtPath,
            renderedRevision: targetSet.revision,
            segmentSnapshots,
          };
          const updatedSet: CaptionSet = {
            ...targetSet,
            target: 'caption-track',
            render: nextRender,
            updatedAt: new Date(ctx.clock.now()).toISOString(),
          };
          await service.saveSet(updatedSet);
          dispatch({ type: 'clearDrafts' });
          await refreshSets();
          ctx.toast.success(
            ctx.i18n.t('captions.renderTimeline'),
            ctx.i18n.t('captions.count', { count: targetSet.segments.length }),
          );
          return true;
        }

        // Remove previously placed raster clips for this set before allocating an empty V2+ track
        if (targetSet.render && targetSet.render.target === 'raster') {
          const prevIds = new Set(Object.values(targetSet.render.segmentClips).flat());
          if (prevIds.size > 0) {
            const toRemove: ClipRef[] = [];
            for (const track of snap.videoTracks) {
              for (const clip of track.clips) {
                if (prevIds.has(clip.ref.nodeId)) {
                  toRemove.push(clip.ref);
                }
              }
            }
            if (toRemove.length > 0) {
              await ctx.host.call('clip.remove', { clips: toRemove, ripple: false });
              snap = await ctx.host.call('sequence.snapshot', { sequenceId: targetSet.sequenceId });
            }
          }
        }

        let minStartTicks = secondsToTicks(targetSet.segments[0]!.start, fr, 'nearest');
        let maxEndTicks = minStartTicks + fr.ticksPerFrame;
        for (const seg of targetSet.segments) {
          const sTicks = secondsToTicks(seg.start, fr, 'nearest');
          const eTicksRaw = secondsToTicks(seg.end, fr, 'nearest');
          const eTicks = eTicksRaw > sTicks ? eTicksRaw : sTicks + fr.ticksPerFrame;
          if (sTicks < minStartTicks) minStartTicks = sTicks;
          if (eTicks > maxEndTicks) maxEndTicks = eTicks;
        }

        // V2+ track safety: NEVER overwrite V1
        let targetTrack = findEmptyCaptionTrack(snap.videoTracks, minStartTicks, maxEndTicks);
        if (targetTrack === null) {
          try {
            await ctx.host.call('sequence.addTracks', { video: 1, audio: 0 });
            const refreshedSnap = await ctx.host.call('sequence.snapshot', {
              sequenceId: targetSet.sequenceId,
            });
            targetTrack = findEmptyCaptionTrack(refreshedSnap.videoTracks, minStartTicks, maxEndTicks);
          } catch {
            // QE addTracks unavailable; refuse to overwrite V1
          }
        }
        if (targetTrack === null) {
          ctx.toast.warning(ctx.i18n.t('captions.renderTimeline'), ctx.i18n.t('reels.noEmptyTrack'));
          return false;
        }

        const preset =
          REELS_STYLE_PRESETS.find((p) => p.id === targetSet.style.preset) ??
          REELS_STYLE_PRESETS.find((p) => p.id === 'minimal-lower') ??
          REELS_STYLE_PRESETS[0]!;
        const settings = targetSet.style.settings ?? {};
        const fontFamily =
          typeof settings['fontFamily'] === 'string' && settings['fontFamily'].trim()
            ? settings['fontFamily'].trim()
            : preset.font.family;
        const fontSizePx =
          typeof settings['fontSizePx'] === 'number' ? settings['fontSizePx'] : preset.font.sizePx;
        const color =
          typeof settings['color'] === 'string' && settings['color'] ? settings['color'] : preset.fill;
        const strokeColor =
          typeof settings['strokeColor'] === 'string' && settings['strokeColor']
            ? settings['strokeColor']
            : preset.stroke?.color ?? '#000000';

        const seqW = snap.sequence.width || 1920;
        const seqH = snap.sequence.height || 1080;
        const runTag = String(ctx.clock.now());

        const rendered: {
          segmentId: string;
          filename: string;
          path: string;
          startTicks: bigint;
          durTicks: bigint;
        }[] = [];

        // Phase 1: Render real Canvas 2D PNGs via renderCaptionCardPngBytes
        for (let i = 0; i < targetSet.segments.length; i++) {
          if (signal.aborted) break;
          const seg = targetSet.segments[i]!;
          const lines = seg.text
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.length > 0);
          if (lines.length === 0) lines.push(seg.text.trim() || ' ');

          const startTicks = secondsToTicks(seg.start, fr, 'nearest');
          const endTicks = secondsToTicks(seg.end, fr, 'nearest');
          const durTicks = endTicks - startTicks > 0n ? endTicks - startTicks : fr.ticksPerFrame;

          const png = renderCaptionCardPngBytes({
            lines,
            fontFamily,
            fontSizePx,
            color,
            strokeColor,
            width: seqW,
            height: seqH,
            style: preset,
            safeArea: 'none',
          });
          const filename = `cap-${targetSet.id}-${runTag}-${String(i).padStart(4, '0')}.png`;
          const pngPath = ctx.fs.join(mediaDir, filename);
          await ctx.fs.writeBinary(pngPath, png);
          rendered.push({ segmentId: seg.id, filename, path: pngPath, startTicks, durTicks });
          report.setProgress(0.45 * ((i + 1) / targetSet.segments.length), `${i + 1}/${targetSet.segments.length}`);
        }

        if (signal.aborted) {
          ctx.toast.info(ctx.i18n.t('captions.renderTimeline'), ctx.i18n.t('toast.cancelled'));
          return false;
        }

        // Phase 2: Batch-import PNGs in chunks preserving order
        const importedItems: (ProjectItemRef | undefined)[] = new Array(rendered.length);
        for (let offset = 0; offset < rendered.length; offset += REELS_IMPORT_BATCH_SIZE) {
          if (signal.aborted) break;
          const slice = rendered.slice(offset, offset + REELS_IMPORT_BATCH_SIZE);
          const imported = await ctx.host.call('project.importFiles', {
            paths: slice.map((r) => r.path),
            binPath: 'Texther/Captions',
          });
          const ordered = matchBatchImported(slice, imported);
          for (let j = 0; j < ordered.length; j++) {
            importedItems[offset + j] = ordered[j];
          }
          report.setProgress(
            0.45 + 0.2 * Math.min(1, (offset + slice.length) / Math.max(1, rendered.length)),
          );
        }

        // Phase 3: Place clips on empty V2+ track with sequenceId
        const segmentClips: Record<string, string[]> = {};
        let placedCount = 0;
        for (let i = 0; i < rendered.length; i++) {
          if (signal.aborted) break;
          const item = importedItems[i];
          const entry = rendered[i]!;
          if (!item) continue;
          const placed = await ctx.host.call('clip.place', {
            sequenceId: targetSet.sequenceId,
            itemNodeId: item.nodeId,
            trackType: 'video',
            trackIndex: targetTrack,
            startTicks: entry.startTicks.toString(),
            durationTicks: entry.durTicks.toString(),
            mode: 'overwrite',
          });
          segmentClips[entry.segmentId] = [placed.nodeId];
          placedCount++;
          report.setProgress(0.65 + 0.35 * ((i + 1) / rendered.length), `${i + 1}/${rendered.length}`);
        }

        const nextRender: RenderState = {
          target: 'raster',
          trackIndex: targetTrack,
          segmentClips,
          renderedRevision: targetSet.revision,
          segmentSnapshots,
        };
        const updatedSet: CaptionSet = {
          ...targetSet,
          target: 'raster',
          render: nextRender,
          updatedAt: new Date(ctx.clock.now()).toISOString(),
        };
        await service.saveSet(updatedSet);

        if (signal.aborted) {
          ctx.toast.info(
            ctx.i18n.t('captions.renderTimeline'),
            placedCount > 0
              ? ctx.i18n.t('toast.cancelledPartial', { done: placedCount, total: rendered.length })
              : ctx.i18n.t('toast.cancelled'),
          );
          return false;
        }

        dispatch({ type: 'clearDrafts' });
        await refreshSets();
        ctx.toast.success(
          ctx.i18n.t('captions.renderTimeline'),
          ctx.i18n.t('captions.count', { count: placedCount }),
        );
        return true;
      });
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  void refreshSets().catch(() => {});

  return {
    getState: () => state,
    dispatch,
    setGlossaryInPlace,
    setDraftEditInPlace,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    refreshSets,
    runTranscribe,
    saveDraftsAndRender,
    destroy() {
      unsubBus();
    },
  };
}
