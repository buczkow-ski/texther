// spec: FEATURES §1, §3, §4 (Text Animate controller: Reels word-by-word captions, Animated Captions, Manual Animations)
import { wireTranscriptToCore } from '../../../background/mcp/handlers/captions';
import {
  type AudioEdl,
  type ClipRef,
  type ClipSnapshot,
  type ComponentInfo,
  type EffectDescriptor,
  type ParamRef,
  type ParamValue,
  type ParamWriteOp,
  type ProjectItemRef,
  type TrackSnapshot,
} from '../../../bridge/host-types';
import { type BakeValue } from '../../../core/animation/bake';
import { ANIMATION_CATALOG, getAnimationById } from '../../../core/animation/catalog/index';
import { compileRecipe, type CurrentValues, type ParamRefShape } from '../../../core/animation/compile';
import { pickRandomAnimationsForClips } from '../../../core/animation/random';
import { type AnimationRecipe, type ChannelId } from '../../../core/animation/recipe';
import { getReelsStylePreset, type ReelsStyle } from '../../../core/captions/data/reels-styles';
import { cardStates } from '../../../core/captions/reels-layout';
import {
  findComponentByEffect,
  findLocalizedParam,
  getEffectLocalizedNames,
  resolveEffectMatchName,
} from '../../../core/premiere/effect-names';
import { frameRateFromWire, type FrameRate } from '../../../core/time/framerate';
import { secondsToTicks } from '../../../core/time/ticks';
import { type TranscriptJson } from '../../../core/transcript/schema';
import { type ToolContext } from '../types';
import { checkPolishGlyphCoverage, renderCaptionCardPngBytes } from './raster-renderer';
import {
  createInitialTextAnimateState,
  reduceTextAnimateState,
  selectedReelsStyle,
  layoutReelsCards,
  type ReelsCustomizations,
  type TextAnimateAction,
  type TextAnimateState,
} from './state';

export const REELS_IMPORT_BATCH_SIZE = 40;

export interface TranscriptMeta {
  audioSignature: string;
  requestedLanguage: string;
  detectedLanguage: string;
  updatedAt: string;
}

export interface ReelsRunRecord {
  sequenceId: string;
  trackIndex: number;
  clipNodeIds: string[];
  runTag: string;
  createdAt: string;
}

export interface TextAnimateController {
  getState(): TextAnimateState;
  dispatch(action: TextAnimateAction): void;
  setReelsFontInPlace(font: string): boolean;
  setReelsOverridesInPlace(overrides: ReelsCustomizations): void;
  subscribe(fn: () => void): () => void;
  loadSystemFonts(): Promise<void>;
  refreshTranscriptStatus(): Promise<void>;
  transcribeActiveSequence(): Promise<TranscriptJson | null>;
  applyReelsCaptions(opts?: {
    wordsPerCard?: number;
    replacePrevious?: boolean;
    forceRetranscribe?: boolean;
  }): Promise<number>;
  applyManualAnimation(random?: boolean): Promise<number>;
  clearTextherAnimations(): Promise<number>;
}

const CATALOG_EFFECT_MATCH_NAMES = new Set<string>([
  'AE.ADBE Motion',
  'AE.ADBE Vector Motion',
  'AE.ADBE Opacity',
  'AE.ADBE Geometry2',
  ...ANIMATION_CATALOG.flatMap((r) => r.requiresEffects ?? []),
]);

export function computeAudioEdlSignature(edl: AudioEdl): string {
  return edl.clips
    .map(
      (c) =>
        `${c.trackIndex}|${c.mediaPath}|${c.srcInSec.toFixed(3)}-${c.srcOutSec.toFixed(3)}@${c.timelineStartSec.toFixed(3)}-${c.timelineEndSec.toFixed(3)}`,
    )
    .join(';');
}

export function findEmptyCaptionTrack(
  videoTracks: readonly TrackSnapshot[],
  rangeStartTicks: bigint,
  rangeEndTicks: bigint,
): number | null {
  for (const track of videoTracks) {
    if (track.index < 1 || track.locked) continue;
    const hasOverlap = track.clips.some((clip) => {
      const cStart = BigInt(clip.startTicks);
      const cEnd = BigInt(clip.endTicks);
      return cStart < rangeEndTicks && cEnd > rangeStartTicks;
    });
    if (!hasOverlap) return track.index;
  }
  return null;
}

export function isRecipeMogrtOnly(recipe: AnimationRecipe): boolean {
  if (recipe.requiresMogrtControls && recipe.requiresMogrtControls.length > 0) return true;
  return recipe.targets.length > 0 && recipe.targets.every((t) => t === 'text-mogrt');
}

export function isRecipeCompatibleWithClip(
  recipe: AnimationRecipe,
  clip: ClipSnapshot,
  components?: readonly ComponentInfo[],
): boolean {
  if (!isRecipeMogrtOnly(recipe)) return true;
  if (!clip.isMogrt) return false;
  const required = recipe.requiresMogrtControls ?? [];
  if (required.length === 0) return true;
  const comps = components ?? clip.components ?? [];
  if (comps.length === 0) return false;
  const paramNames = new Set(comps.flatMap((c) => c.params.map((p) => p.displayName.trim().toLowerCase())));
  return required.every((ctrl) => paramNames.has(ctrl.trim().toLowerCase()));
}

function toBakeValue(v: ParamValue | undefined): BakeValue | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (
    Array.isArray(v) &&
    v.length >= 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1])
  ) {
    return [v[0], v[1]];
  }
  return undefined;
}

function channelToLookup(channel: ChannelId): { effect: string; param: string; isMogrt?: boolean } | null {
  switch (channel) {
    case 'motion.position':
      return { effect: 'AE.ADBE Motion', param: 'position' };
    case 'motion.scale':
      return { effect: 'AE.ADBE Motion', param: 'scale' };
    case 'motion.scaleWidth':
      return { effect: 'AE.ADBE Motion', param: 'scaleWidth' };
    case 'motion.rotation':
      return { effect: 'AE.ADBE Motion', param: 'rotation' };
    case 'motion.anchor':
      return { effect: 'AE.ADBE Motion', param: 'anchorPoint' };
    case 'opacity.opacity':
      return { effect: 'AE.ADBE Opacity', param: 'opacity' };
    case 'transform.position':
      return { effect: 'AE.ADBE Geometry2', param: 'position' };
    case 'transform.scale':
      return { effect: 'AE.ADBE Geometry2', param: 'scaleHeight' };
    case 'transform.skew':
      return { effect: 'AE.ADBE Geometry2', param: 'skew' };
    case 'transform.rotation':
      return { effect: 'AE.ADBE Geometry2', param: 'rotation' };
    case 'transform.opacity':
      return { effect: 'AE.ADBE Geometry2', param: 'opacity' };
    case 'transform.shutter':
      return { effect: 'AE.ADBE Geometry2', param: 'shutterAngle' };
    default:
      break;
  }
  if (channel.startsWith('effect:')) {
    const parts = channel.split(':');
    const matchName = parts[1] ?? '';
    const paramName = parts.slice(2).join(':');
    if (matchName && paramName) {
      return { effect: matchName, param: paramName };
    }
  }
  if (channel.startsWith('mogrt:')) {
    const controlName = channel.slice('mogrt:'.length);
    if (controlName) {
      return { effect: 'AE.ADBE Text', param: controlName, isMogrt: true };
    }
  }
  return null;
}

export function resolveChannelFromComponents(
  channel: ChannelId,
  components: readonly ComponentInfo[],
  clipRef: ClipRef,
): { paramRef: ParamRefShape; currentValue?: BakeValue } | null {
  const lookup = channelToLookup(channel);
  if (!lookup) return null;

  if (lookup.isMogrt) {
    const needle = lookup.param.trim().toLowerCase();
    for (const comp of components) {
      const param = comp.params.find((p) => p.displayName.trim().toLowerCase() === needle);
      if (param) {
        const cur = toBakeValue(param.value);
        return {
          paramRef: {
            ...clipRef,
            componentIndex: comp.index,
            matchName: comp.matchName,
            paramIndex: param.index,
            displayName: param.displayName,
          },
          ...(cur !== undefined ? { currentValue: cur } : {}),
        };
      }
    }
    return null;
  }

  let comp = findComponentByEffect(components, lookup.effect);
  if (!comp && lookup.effect === 'AE.ADBE Motion') {
    comp = findComponentByEffect(components, 'AE.ADBE Vector Motion');
  }
  if (!comp) return null;

  const param = findLocalizedParam(comp, lookup.param);
  if (!param) return null;

  const cur = toBakeValue(param.value);
  return {
    paramRef: {
      ...clipRef,
      componentIndex: comp.index,
      matchName: comp.matchName,
      paramIndex: param.index,
      displayName: param.displayName,
    },
    ...(cur !== undefined ? { currentValue: cur } : {}),
  };
}

function resolveRecipeBindings(recipe: AnimationRecipe, components: readonly ComponentInfo[], clip: ClipRef) {
  const current: CurrentValues = {};
  const resolvedMap = new Map<ChannelId, ParamRefShape>();
  for (const ch of recipe.channels) {
    const resolved = resolveChannelFromComponents(ch.channel, components, clip);
    if (resolved) {
      resolvedMap.set(ch.channel, resolved.paramRef);
      if (resolved.currentValue !== undefined) {
        current[ch.channel] = resolved.currentValue;
      }
    }
  }

  return { current, resolveParam: (channel: ChannelId) => resolvedMap.get(channel) ?? null };
}

const CARD_ENTRANCES = {
  'pop-in': { id: 'move.pop', intensity: 0.16 },
  'slide-up': { id: 'move.slide-up', intensity: 0.12 },
  'fade-scale': { id: 'move.zoom-in', intensity: 0.1 },
};

async function compileCardEntrance(
  ctx: ToolContext,
  entrance: Exclude<ReelsStyle['entranceAnimation'], undefined | 'none'>,
  clip: ClipRef,
  entry: { startTicks: bigint; durTicks: bigint },
  frameRate: FrameRate,
): Promise<ParamWriteOp[]> {
  const { id, intensity } = CARD_ENTRANCES[entrance];
  const base = getAnimationById(id);
  if (!base) return [];
  // Stretch opacity across the whole entrance, including two-frame word clips.
  // An absolute start preserves the full fade with a five percent zoom.
  const recipe: AnimationRecipe = {
    ...base,
    channels: base.channels.map((channel) => {
      if (channel.channel !== 'opacity.opacity') return channel;
      return {
        ...channel,
        keys: [
          { t: 0, v: entrance === 'fade-scale' ? { abs: 0 } : { mul: 0 }, ease: 'quad-out' },
          { t: 1, v: { mul: 1 } },
        ],
      };
    }),
  };
  const components = await ctx.host.call('clip.components', { clip, withValues: true });
  const bindings = resolveRecipeBindings(recipe, components, clip);
  // Finish on a visible frame before the next word replaces the PNG.
  const lastFrame = entry.startTicks + entry.durTicks - frameRate.ticksPerFrame;
  return compileRecipe(recipe, {
    direction: 'in',
    frames: Math.round(frameRate.fps * 0.16),
    intensity,
    frameRate,
    clipRef: clip,
    clip: { startTicks: entry.startTicks, endTicks: lastFrame },
    ...bindings,
  });
}

function matchImportedItemsToOrder(
  slice: readonly { filename: string }[],
  imported: readonly ProjectItemRef[],
): (ProjectItemRef | undefined)[] {
  const result: (ProjectItemRef | undefined)[] = new Array(slice.length);
  const used = new Set<number>();

  // Pass 1: match by filename/basename in treePath
  for (let i = 0; i < slice.length; i++) {
    const want = slice[i]!.filename.toLowerCase();
    const idx = imported.findIndex(
      (item, j) => !used.has(j) && item.treePath.replace(/\\/g, '/').toLowerCase().endsWith(want),
    );
    if (idx >= 0) {
      used.add(idx);
      result[i] = imported[idx];
    }
  }

  // Pass 2: positional fallback for any unmatched entries
  for (let i = 0; i < slice.length; i++) {
    if (result[i]) continue;
    if (i < imported.length && !used.has(i)) {
      used.add(i);
      result[i] = imported[i];
    } else {
      const nextFree = imported.findIndex((_, j) => !used.has(j));
      if (nextFree >= 0) {
        used.add(nextFree);
        result[i] = imported[nextFree];
      }
    }
  }

  return result;
}

export function createTextAnimateController(ctx: ToolContext): TextAnimateController {
  let state = createInitialTextAnimateState();
  let running = false;
  let manualRunning = false;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: TextAnimateAction): void => {
    if (action.type === 'setReelsStyle') {
      const preset = getReelsStylePreset(action.styleId);
      const nextFont = action.font ?? preset?.font.family ?? state.reelsFont;
      const nextHasPolish =
        action.hasPolish !== undefined ? action.hasPolish : checkPolishGlyphCoverage(nextFont);
      state = reduceTextAnimateState(state, {
        ...action,
        font: nextFont,
        hasPolish: nextHasPolish,
      });
      notify();
      return;
    }
    state = reduceTextAnimateState(state, action);
    notify();
  };

  const setReelsFontInPlace = (font: string): boolean => {
    const hasPolish = checkPolishGlyphCoverage(font);
    state = reduceTextAnimateState(state, { type: 'setReelsFont', font, hasPolish });
    return hasPolish;
  };

  const ensureHelperReady = async (): Promise<void> => {
    if (ctx.helper.status().state === 'ready') return;
    try {
      await ctx.helper.models();
    } catch {
      await ctx.helper.start();
    }
  };

  const loadSystemFonts = async (): Promise<void> => {
    if (typeof ctx.helper.fonts !== 'function') return;
    try {
      const list = await ctx.helper.fonts();
      if (Array.isArray(list) && list.length > 0) {
        const families = list
          .map((f) => f.family)
          .filter((f): f is string => typeof f === 'string' && f.trim().length > 0);
        if (families.length > 0) {
          dispatch({ type: 'setAvailableFonts', fonts: families });
        }
      }
    } catch {
      // helper may not be running yet; keep default font suggestions
    }
  };

  const computeTranscriptStaleness = async (
    sequenceId: string,
    endTicks: string,
    tr: TranscriptJson | null,
    meta: TranscriptMeta | null,
  ): Promise<boolean> => {
    if (!tr || tr.words.length === 0) return false;
    if (
      state.reelsLanguage !== 'auto' &&
      tr.language !== state.reelsLanguage &&
      meta?.requestedLanguage !== state.reelsLanguage
    ) {
      return true;
    }
    if (meta?.audioSignature) {
      try {
        const edl = await ctx.host.call('audio.edl', {
          sequenceId,
          range: { startTicks: '0', endTicks },
          tracks: 'unmuted',
        });
        if (computeAudioEdlSignature(edl) !== meta.audioSignature) {
          return true;
        }
      } catch {
        // ignore if audio.edl unavailable in probe
      }
    }
    return false;
  };

  const refreshTranscriptStatus = async (): Promise<void> => {
    try {
      const active = await ctx.host.call('sequence.active');
      if (!active) {
        dispatch({ type: 'setReelsTranscriptStatus', count: null, stale: false, hasPreviousRun: false });
        return;
      }
      const [tr, meta, prevRun] = await Promise.all([
        ctx.store.readJson<TranscriptJson | null>(`transcripts/${active.sequenceId}.json`, () => null),
        ctx.store.readJson<TranscriptMeta | null>(`transcripts/${active.sequenceId}.meta.json`, () => null),
        ctx.store.readJson<ReelsRunRecord | null>(`reels-runs/${active.sequenceId}.json`, () => null),
      ]);
      const stale = await computeTranscriptStaleness(active.sequenceId, active.durationTicks, tr, meta);
      dispatch({
        type: 'setReelsTranscriptStatus',
        count: tr ? tr.words.length : 0,
        ...(tr ? { source: tr } : {}),
        stale,
        hasPreviousRun: Boolean(prevRun && prevRun.clipNodeIds.length > 0),
      });
    } catch {
      // ignore offline probe error
    }
  };

  const runTranscribeInternal = async (
    sequenceId: string,
    report?: (progress: number, stage?: string) => void,
    signal?: AbortSignal,
  ): Promise<TranscriptJson | null> => {
    const snap = await ctx.host.call('sequence.snapshot', { sequenceId });
    const fr = frameRateFromWire(snap.sequence.frameRate);
    const edl = await ctx.host.call('audio.edl', {
      sequenceId,
      range: { startTicks: '0', endTicks: snap.sequence.endTicks },
      tracks: 'unmuted',
    });
    if (edl.clips.length === 0) {
      ctx.toast.warning(ctx.i18n.t('transcribe.title'), ctx.i18n.t('reels.noAudioClips'));
      return null;
    }

    const audioSignature = computeAudioEdlSignature(edl);
    await ensureHelperReady();
    const curSettings = ctx.settings.all();
    const requestedLanguage = state.reelsLanguage;
    const job = await ctx.helper.transcribe({
      audio: { kind: 'edl', edl },
      model: curSettings.transcription.model,
      language: requestedLanguage,
      task: 'transcribe',
      vad: {
        enabled: curSettings.transcription.vad,
        threshold: 0.5,
        minSpeechMs: 250,
        minSilenceMs: 200,
        speechPadMs: 30,
      },
      wordTimestamps: true,
      device: curSettings.helper.device,
      emitPartial: true,
    });

    const onAbort = (): void => {
      void job.cancel();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const unsubProg = job.progress$.subscribe((p) => {
      report?.(p.progress, p.stage);
    });

    try {
      const wire = await job.result;
      if (signal?.aborted) return null;
      const proj = await ctx.host.call('project.info');
      const projectKey = proj?.path || proj?.name || 'unsaved';
      const coreTr = wireTranscriptToCore(wire, {
        sequenceId,
        sequenceName: snap.sequence.name,
        projectKey,
        fps: fr.fps,
        dropFrame: fr.dropFrame,
      });
      const meta: TranscriptMeta = {
        audioSignature,
        requestedLanguage,
        detectedLanguage: coreTr.language,
        updatedAt: new Date(ctx.clock.now()).toISOString(),
      };
      await ctx.store.writeJson(`transcripts/${sequenceId}.json`, coreTr);
      await ctx.store.writeJson(`transcripts/${sequenceId}.meta.json`, meta);
      dispatch({
        type: 'setReelsTranscriptStatus',
        count: coreTr.words.length,
        source: coreTr,
        stale: false,
        hasPreviousRun: state.reelsHasPreviousRun,
      });
      return coreTr;
    } finally {
      unsubProg();
      signal?.removeEventListener('abort', onAbort);
    }
  };

  const transcribeActiveSequence = async (): Promise<TranscriptJson | null> => {
    if (running) return null;
    running = true;
    dispatch({ type: 'setReelsBusy', busy: true });
    try {
      return await ctx.busy.run(ctx.i18n.t('transcribe.run'), async (signal, report) => {
        const active = await ctx.host.call('sequence.active');
        if (!active) {
          ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
          return null;
        }
        const tr = await runTranscribeInternal(
          active.sequenceId,
          (p, st) => report.setProgress(p, st),
          signal,
        );
        if (signal.aborted) {
          ctx.toast.info(ctx.i18n.t('transcribe.title'), ctx.i18n.t('toast.cancelled'));
          return null;
        }
        if (tr) {
          ctx.toast.success(
            ctx.i18n.t('transcribe.title'),
            ctx.i18n.t('captions.wordCount', { count: tr.words.length }),
          );
        }
        return tr;
      });
    } finally {
      running = false;
      dispatch({ type: 'setReelsBusy', busy: false });
    }
  };

  const applyReelsCaptions = async (opts?: {
    wordsPerCard?: number;
    replacePrevious?: boolean;
    forceRetranscribe?: boolean;
  }): Promise<number> => {
    if (running) return 0;
    running = true;
    dispatch({ type: 'setReelsBusy', busy: true });
    try {
      return await ctx.busy.run(ctx.i18n.t('reels.title'), async (signal, report) => {
        const active = await ctx.host.call('sequence.active');
        if (!active) {
          ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
          return 0;
        }
        let snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
        const fr = frameRateFromWire(snap.sequence.frameRate);
        let tr = await ctx.store.readJson<TranscriptJson | null>(
          `transcripts/${active.sequenceId}.json`,
          () => null,
        );
        const meta = await ctx.store.readJson<TranscriptMeta | null>(
          `transcripts/${active.sequenceId}.meta.json`,
          () => null,
        );
        const stale = await computeTranscriptStaleness(active.sequenceId, snap.sequence.endTicks, tr, meta);
        if (!tr || tr.words.length === 0 || opts?.forceRetranscribe || stale) {
          tr = await runTranscribeInternal(
            active.sequenceId,
            (p, st) => report.setProgress(p * 0.35, st),
            signal,
          );
          if (!tr || tr.words.length === 0) return 0;
        }
        if (signal.aborted) {
          ctx.toast.info(ctx.i18n.t('reels.title'), ctx.i18n.t('toast.cancelled'));
          return 0;
        }

        const style = selectedReelsStyle(state);
        const cards = layoutReelsCards(state, tr, fr, opts?.wordsPerCard);
        if (cards.length === 0) return 0;

        const cardById = new Map(cards.map((c) => [c.id, c]));
        const states =
          state.reelsHighlightMode === 'none'
            ? cards.map((c) => ({
                cardId: c.id,
                start: c.start,
                end: c.end,
                activeWordId: null as number | null,
              }))
            : cardStates(cards);
        if (states.length === 0) return 0;

        // Clean Regenerate / Replace: remove previous caption run clips before selecting track
        if (opts?.replacePrevious) {
          const prevRun = await ctx.store.readJson<ReelsRunRecord | null>(
            `reels-runs/${active.sequenceId}.json`,
            () => null,
          );
          if (prevRun && prevRun.clipNodeIds.length > 0) {
            const prevIds = new Set(prevRun.clipNodeIds);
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
              snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
            }
          }
        }

        let minStartTicks = secondsToTicks(states[0]!.start, fr, 'nearest');
        let maxEndTicks = minStartTicks + fr.ticksPerFrame;
        for (const st of states) {
          const sTicks = secondsToTicks(st.start, fr, 'nearest');
          const eTicksRaw = secondsToTicks(st.end, fr, 'nearest');
          const eTicks = eTicksRaw > sTicks ? eTicksRaw : sTicks + fr.ticksPerFrame;
          if (sTicks < minStartTicks) minStartTicks = sTicks;
          if (eTicks > maxEndTicks) maxEndTicks = eTicks;
        }

        let targetTrack = findEmptyCaptionTrack(snap.videoTracks, minStartTicks, maxEndTicks);
        if (targetTrack === null) {
          try {
            await ctx.host.call('sequence.addTracks', { video: 1, audio: 0 });
            const refreshedSnap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
            targetTrack = findEmptyCaptionTrack(refreshedSnap.videoTracks, minStartTicks, maxEndTicks);
          } catch {
            // QE addTracks unavailable; fall through to non-destructive warning
          }
        }
        if (targetTrack === null) {
          ctx.toast.warning(ctx.i18n.t('reels.title'), ctx.i18n.t('reels.noEmptyTrack'));
          return 0;
        }

        const proj = await ctx.host.call('project.info');
        const mediaDir = ctx.paths.projectMediaDir(proj?.path || null, 'Reels');
        await ctx.fs.mkdir(mediaDir);

        const runTag = String(ctx.clock.now());
        const rendered: {
          filename: string;
          path: string;
          startTicks: bigint;
          durTicks: bigint;
          firstState: boolean;
        }[] = [];

        // Phase 1: Render and write all PNGs to disk
        for (let i = 0; i < states.length; i++) {
          if (signal.aborted) break;
          const st = states[i]!;
          const card = cardById.get(st.cardId);
          if (!card) continue;

          const startTicks = secondsToTicks(st.start, fr, 'nearest');
          const endTicks = secondsToTicks(st.end, fr, 'nearest');
          const durTicks = endTicks - startTicks > 0n ? endTicks - startTicks : fr.ticksPerFrame;

          const png = renderCaptionCardPngBytes({
            lines: card.lines.map((l) => l.words.map((w) => w.text).join(' ')),
            styledLines: card.lines,
            activeWordId: st.activeWordId,
            style,
            fontFamily: style.font.family,
            fontSizePx: style.font.sizePx,
            color: style.fill,
            ...(style.stroke ? { strokeColor: style.stroke.color } : {}),
            width: snap.sequence.width,
            height: snap.sequence.height,
          });

          const filename = `reel-${runTag}-${String(i).padStart(4, '0')}.png`;
          const pngPath = ctx.fs.join(mediaDir, filename);
          await ctx.fs.writeBinary(pngPath, png);
          rendered.push({
            filename,
            path: pngPath,
            startTicks,
            durTicks,
            firstState: states[i - 1]?.cardId !== st.cardId,
          });
          report.setProgress(0.35 + 0.25 * ((i + 1) / states.length), `${i + 1}/${states.length}`);
        }

        if (signal.aborted) {
          ctx.toast.info(ctx.i18n.t('reels.title'), ctx.i18n.t('toast.cancelled'));
          return 0;
        }

        // Phase 2: Batch-import PNGs in chunks of REELS_IMPORT_BATCH_SIZE preserving exact path order
        const importedItems: (ProjectItemRef | undefined)[] = new Array(rendered.length);
        for (let offset = 0; offset < rendered.length; offset += REELS_IMPORT_BATCH_SIZE) {
          if (signal.aborted) break;
          const slice = rendered.slice(offset, offset + REELS_IMPORT_BATCH_SIZE);
          const imported = await ctx.host.call('project.importFiles', {
            paths: slice.map((r) => r.path),
            binPath: 'Texther/Reels',
          });
          const ordered = matchImportedItemsToOrder(slice, imported);
          for (let j = 0; j < ordered.length; j++) {
            importedItems[offset + j] = ordered[j];
          }
          report.setProgress(
            0.6 + 0.15 * Math.min(1, (offset + slice.length) / Math.max(1, rendered.length)),
            `${Math.min(rendered.length, offset + slice.length)}/${rendered.length}`,
          );
        }

        // Phase 3: Place imported clips on target track in exact order
        let placedCount = 0;
        let missedEntrances = 0;
        const entrance = style.entranceAnimation ?? 'none';
        const placedNodeIds: string[] = [];
        for (let i = 0; i < rendered.length; i++) {
          if (signal.aborted) break;
          const item = importedItems[i];
          const entry = rendered[i]!;
          if (!item) continue;
          const placed = await ctx.host.call('clip.place', {
            sequenceId: active.sequenceId,
            itemNodeId: item.nodeId,
            trackType: 'video',
            trackIndex: targetTrack,
            startTicks: entry.startTicks.toString(),
            durationTicks: entry.durTicks.toString(),
            mode: 'overwrite',
          });
          placedNodeIds.push(placed.nodeId);
          placedCount++;
          if (entry.firstState && entrance !== 'none' && entry.durTicks > fr.ticksPerFrame) {
            try {
              const ops = await compileCardEntrance(ctx, entrance, placed, entry, fr);
              if (!ops.length || !(await ctx.host.call('param.write', { ops })).applied) {
                missedEntrances++;
              }
            } catch {
              // Keep placed captions replaceable even on hosts without keyframe support.
              missedEntrances++;
            }
          }
          report.setProgress(0.75 + 0.25 * ((i + 1) / rendered.length), `${i + 1}/${rendered.length}`);
        }

        if (placedNodeIds.length > 0) {
          const runRecord: ReelsRunRecord = {
            sequenceId: active.sequenceId,
            trackIndex: targetTrack,
            clipNodeIds: placedNodeIds,
            runTag,
            createdAt: new Date(ctx.clock.now()).toISOString(),
          };
          await ctx.store.writeJson(`reels-runs/${active.sequenceId}.json`, runRecord);
          dispatch({
            type: 'setReelsTranscriptStatus',
            count: tr.words.length,
            source: tr,
            stale: false,
            hasPreviousRun: true,
          });
        }

        if (signal.aborted) {
          ctx.toast.info(
            ctx.i18n.t('reels.title'),
            placedCount > 0
              ? ctx.i18n.t('toast.cancelledPartial', { done: placedCount, total: rendered.length })
              : ctx.i18n.t('toast.cancelled'),
          );
          return placedCount;
        }

        if (missedEntrances) {
          ctx.toast.warning(
            ctx.i18n.t('reels.title'),
            ctx.i18n.t('reels.entranceSkipped', { count: missedEntrances }),
          );
        } else {
          ctx.toast.success(ctx.i18n.t('reels.title'), ctx.i18n.t('captions.count', { count: placedCount }));
        }
        return placedCount;
      });
    } finally {
      running = false;
      dispatch({ type: 'setReelsBusy', busy: false });
    }
  };

  const applyManualAnimation = async (random = false): Promise<number> => {
    if (manualRunning) return 0;
    manualRunning = true;
    try {
      return await ctx.busy.run(ctx.i18n.t('manual.title'), async () => {
        const active = await ctx.host.call('sequence.active');
        if (!active) {
          ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
          return 0;
        }
        const snap = await ctx.host.call('sequence.snapshot', {
          sequenceId: active.sequenceId,
          components: true,
        });
        const fr = frameRateFromWire(snap.sequence.frameRate);
        const selected = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
        if (selected.length === 0) return 0;

        let availableVideoEffects: EffectDescriptor[] | null = null;
        const resolveEffectDescriptor = async (reqMatchName: string): Promise<EffectDescriptor> => {
          if (availableVideoEffects === null) {
            try {
              availableVideoEffects = await ctx.host.call('effect.list', { kind: 'video' });
            } catch {
              availableVideoEffects = [];
            }
          }
          const localizedNames = getEffectLocalizedNames(reqMatchName).map((n) => n.toLowerCase());
          const found = availableVideoEffects.find(
            (fx) =>
              fx.matchName.toLowerCase() === reqMatchName.toLowerCase() ||
              localizedNames.includes(fx.displayName.toLowerCase()) ||
              resolveEffectMatchName(fx.displayName) === reqMatchName,
          );
          if (found) return found;
          return {
            kind: 'video',
            matchName: reqMatchName,
            displayName: getEffectLocalizedNames(reqMatchName)[0] ?? reqMatchName,
          };
        };

        const fetchClipComponents = async (clip: ClipSnapshot): Promise<ComponentInfo[]> => {
          try {
            return await ctx.host.call('clip.components', { clip: clip.ref, withValues: true });
          } catch {
            const refreshed = await ctx.host.call('sequence.snapshot', {
              sequenceId: active.sequenceId,
              components: true,
            });
            const found = refreshed.videoTracks
              .flatMap((t) => t.clips)
              .find((c) => c.ref.nodeId === clip.ref.nodeId);
            return found?.components ?? clip.components ?? [];
          }
        };

        const catPool = ANIMATION_CATALOG.filter((r) => r.category === state.manualCategory);
        const chosenRecipe = getAnimationById(state.manualRecipeId) ?? ANIMATION_CATALOG[0]!;

        let count = 0;
        let skippedIncompatible = 0;

        for (let i = 0; i < selected.length; i++) {
          const clip = selected[i]!;
          let components: ComponentInfo[] = clip.components ?? (await fetchClipComponents(clip));

          let recipe: AnimationRecipe | undefined;
          if (random) {
            const compatiblePool = catPool.filter((r) => isRecipeCompatibleWithClip(r, clip, components));
            if (compatiblePool.length === 0) {
              skippedIncompatible++;
              continue;
            }
            const pickRes = pickRandomAnimationsForClips(compatiblePool, 1, {
              seed: ctx.clock.now() + i * 997,
              categories: [state.manualCategory],
            });
            recipe = pickRes.ok ? pickRes.value[0] : compatiblePool[0];
          } else {
            if (!isRecipeCompatibleWithClip(chosenRecipe, clip, components)) {
              skippedIncompatible++;
              continue;
            }
            recipe = chosenRecipe;
          }

          if (!recipe) continue;

          // Ensure all required effects are added to the clip before compiling
          let addedEffect = false;
          for (const reqMatchName of recipe.requiresEffects ?? []) {
            if (!findComponentByEffect(components, reqMatchName)) {
              const descriptor = await resolveEffectDescriptor(reqMatchName);
              await ctx.host.call('effect.add', { clips: [clip.ref], effect: descriptor });
              addedEffect = true;
            }
          }
          if (addedEffect) {
            components = await fetchClipComponents(clip);
          }

          // Resolve real component/param indices + current values from clip.components
          const bindings = resolveRecipeBindings(recipe, components, clip.ref);

          const dirs: ('in' | 'out' | 'loop')[] =
            state.manualDirection === 'inout' ? ['in', 'out'] : [state.manualDirection];
          const ops: ParamWriteOp[] = [];
          for (const direction of dirs) {
            const compiled = compileRecipe(recipe, {
              direction,
              frames: state.manualFrames,
              intensity: state.manualIntensity,
              clip: { startTicks: BigInt(clip.startTicks), endTicks: BigInt(clip.endTicks) },
              frameRate: fr,
              clipRef: clip.ref,
              ...bindings,
            });
            ops.push(...compiled);
          }

          if (ops.length > 0) {
            await ctx.host.call('param.write', { ops });
            count++;
          }
        }

        if (count === 0 && skippedIncompatible > 0) {
          ctx.toast.warning(ctx.i18n.t('manual.title'), ctx.i18n.t('manual.noCompatibleClips'));
          return 0;
        }
        ctx.toast.success(ctx.i18n.t('manual.title'), `${count}`);
        return count;
      });
    } finally {
      manualRunning = false;
    }
  };

  const clearTextherAnimations = async (): Promise<number> => {
    const active = await ctx.host.call('sequence.active');
    if (!active) return 0;
    const snap = await ctx.host.call('sequence.snapshot', {
      sequenceId: active.sequenceId,
      components: true,
    });
    const selected = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
    let cleared = 0;
    for (const clip of selected) {
      let components = clip.components;
      if (!components) {
        try {
          components = await ctx.host.call('clip.components', { clip: clip.ref, withValues: true });
        } catch {
          components = [];
        }
      }
      if (!components || components.length === 0) continue;

      const params: ParamRef[] = [];
      const seen = new Set<string>();
      for (const comp of components) {
        const canonicalMatch =
          resolveEffectMatchName(comp.matchName) ??
          resolveEffectMatchName(comp.displayName) ??
          comp.matchName;
        const isKnownAnimatedComp = CATALOG_EFFECT_MATCH_NAMES.has(canonicalMatch);

        for (const p of comp.params) {
          const hasKeys = p.timeVarying || (Array.isArray(p.keys) && p.keys.length > 0);
          if (!hasKeys && !isKnownAnimatedComp) continue;
          const key = `${comp.index}:${p.index}`;
          if (seen.has(key)) continue;
          seen.add(key);
          params.push({
            ...clip.ref,
            componentIndex: comp.index,
            matchName: comp.matchName,
            paramIndex: p.index,
            displayName: p.displayName,
          });
        }
      }

      if (params.length > 0) {
        await ctx.host.call('param.clearKeys', { params });
        cleared++;
      }
    }
    ctx.toast.info(ctx.i18n.t('manual.clear'), `${cleared}`);
    return cleared;
  };

  state = reduceTextAnimateState(state, {
    type: 'setReelsFont',
    font: state.reelsFont,
    hasPolish: checkPolishGlyphCoverage(state.reelsFont),
  });

  return {
    getState: () => state,
    dispatch,
    setReelsFontInPlace,
    setReelsOverridesInPlace(overrides) {
      state = reduceTextAnimateState(state, { type: 'setReelsOverrides', overrides });
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    loadSystemFonts,
    refreshTranscriptStatus,
    transcribeActiveSequence,
    applyReelsCaptions,
    applyManualAnimation,
    clearTextherAnimations,
  };
}
