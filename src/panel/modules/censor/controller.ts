// spec: FEATURES §9 (Auto Censor controller: profanity match + planCensorApply volume dip / cut & disable + 1 kHz WAV beep)
import {
  type ClipRef,
  type ClipSnapshot,
  type ComponentInfo,
  type ParamInfo,
  type ParamWriteOp,
} from '../../../bridge/host-types';
import { generateBeepWav } from '../../../core/audio/wav';
import { matchProfanity, parseProfanityList } from '../../../core/censor/match';
import { planCensorApply, type CensorAudioClipRef, type CensorAudioTrackInfo } from '../../../core/censor/plan';
import { resolveEffectMatchName } from '../../../core/premiere/effect-names';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { type TranscriptJson } from '../../../core/transcript/schema';
import { type ToolContext } from '../types';
import {
  createInitialCensorState,
  reduceCensorState,
  type CensorAction,
  type CensorState,
} from './state';

const VOLUME_LEVEL_ALIASES = new Set(['level', 'poziom', 'pegel', 'niveau', 'nivel', 'livello']);

function findVolumeLevelParam(
  components: readonly ComponentInfo[] | undefined,
): { component: ComponentInfo; param: ParamInfo } | null {
  if (!components || components.length === 0) return null;
  const vol = components.find(
    (c) =>
      c.matchName === 'AE.ADBE AudVolume' ||
      resolveEffectMatchName(c.matchName) === 'AE.ADBE AudVolume' ||
      resolveEffectMatchName(c.displayName) === 'AE.ADBE AudVolume',
  );
  if (!vol || vol.params.length === 0) return null;
  const level =
    vol.params.find((p) => VOLUME_LEVEL_ALIASES.has(p.displayName.trim().toLowerCase())) ??
    vol.params[0];
  if (!level) return null;
  return { component: vol, param: level };
}

export interface CensorController {
  getState(): CensorState;
  dispatch(action: CensorAction): void;
  subscribe(fn: () => void): () => void;
  scan(): Promise<number>;
  apply(): Promise<number>;
}

export function createCensorController(ctx: ToolContext): CensorController {
  let state = createInitialCensorState();
  let running = false;
  let runCounter = 0;
  let rememberedBeepTrackIndex: number | undefined;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: CensorAction): void => {
    state = reduceCensorState(state, action);
    notify();
  };

  const scan = async (): Promise<number> => {
    if (running) return 0;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('censor.scan'),
        async () => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return 0;
          }
          const tr = await ctx.store.readJson<TranscriptJson | null>(
            `transcripts/${active.sequenceId}.json`,
            () => null,
          );
          if (!tr) {
            ctx.toast.warning(ctx.i18n.t('censor.title'), ctx.i18n.t('censor.noTranscript'));
            return 0;
          }
          const listPath = ctx.fs.join(ctx.paths.extensionRoot, 'assets', 'profanity', `${state.language}.txt`);
          const listText = (await ctx.fs.exists(listPath))
            ? await ctx.fs.readText(listPath)
            : 'kurw*\npierdol*\nfuck*\nshit*\n';
          const compiled = parseProfanityList(listText, state.language);
          const hits = matchProfanity(
            tr.words.map((w) => ({ id: w.i, text: w.text, start: w.start, end: w.end })),
            [compiled],
          );
          dispatch({ type: 'setHits', hits });
          if (hits.length === 0) {
            ctx.toast.info(ctx.i18n.t('censor.title'), ctx.i18n.t('censor.hitsCount', { count: 0 }));
          }
          return hits.length;
        },
        { owner: 'auto-censor' },
      );
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  const apply = async (): Promise<number> => {
    if (running) return 0;
    const enabled = state.hits.filter((_, idx) => !state.disabledHitIndices.includes(idx));
    if (enabled.length === 0) return 0;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('censor.apply'),
        async (signal, report) => {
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

          const audioClips: CensorAudioClipRef[] = [];
          const clipLookup = new Map<string, ClipSnapshot>();
          const audioTracks: CensorAudioTrackInfo[] = snap.audioTracks.map((t) => {
            const trackClips = t.clips.map((c) => {
              const startSec = ticksToSeconds(BigInt(c.startTicks));
              const endSec = ticksToSeconds(BigInt(c.endTicks));
              if (!t.muted && !t.locked && !c.disabled) {
                const vol = findVolumeLevelParam(c.components);
                const currentVolumeParam =
                  vol && typeof vol.param.value === 'number' && Number.isFinite(vol.param.value)
                    ? vol.param.value
                    : undefined;
                const refEntry: CensorAudioClipRef = {
                  nodeId: c.ref.nodeId,
                  trackIndex: t.index,
                  startSec,
                  endSec,
                };
                if (currentVolumeParam !== undefined) {
                  refEntry.currentVolumeParam = currentVolumeParam;
                }
                audioClips.push(refEntry);
                clipLookup.set(`${t.index}:${c.ref.nodeId}`, c);
              }
              return { startSec, endSec };
            });
            return {
              index: t.index,
              name: t.name,
              locked: t.locked,
              clips: trackClips,
            };
          });

          const plan = planCensorApply(enabled, {
            method: state.method === 'volume' ? 'volume-dip' : 'cut-disable',
            sound: state.sound,
            trackItemDisabledCap: ctx.caps.trackItemDisabled,
            frameRate: fr,
            audioClips,
            audioTracks,
            ...(rememberedBeepTrackIndex !== undefined ? { rememberedBeepTrackIndex } : {}),
          });

          if (signal.aborted) return 0;
          report.setProgress(0.25);

          // 1. Dip volume or cut & disable underlying audio clips
          if (plan.volumeDips.length > 0) {
            const ops: ParamWriteOp[] = [];
            for (const dip of plan.volumeDips) {
              const clipSnap = clipLookup.get(`${dip.trackIndex}:${dip.clipNodeId}`);
              if (!clipSnap) continue;
              const comps =
                clipSnap.components && clipSnap.components.length > 0
                  ? clipSnap.components
                  : await ctx.host.call('clip.components', { clip: clipSnap.ref, withValues: true });
              const vol = findVolumeLevelParam(comps);
              if (!vol) continue;
              ops.push({
                op: 'setKeys',
                param: {
                  ...clipSnap.ref,
                  componentIndex: vol.component.index,
                  matchName: vol.component.matchName,
                  paramIndex: vol.param.index,
                  displayName: vol.param.displayName,
                },
                keys: dip.keys.map((k) => ({
                  ticks: k.ticks,
                  value: k.value,
                  interp: k.interp,
                })),
              });
            }
            if (ops.length > 0) {
              await ctx.host.call('param.write', { ops });
            }
          }

          if (plan.cutDisables.length > 0) {
            const razorCuts = plan.cutDisables
              .filter((cd) => cd.razorTicks.length > 0)
              .map((cd) => ({
                trackType: 'audio' as const,
                trackIndex: cd.trackIndex,
                ticks: cd.razorTicks,
              }));
            if (razorCuts.length > 0) {
              await ctx.host.call('clip.razor', { cuts: razorCuts });
            }
            const afterSnap = await ctx.host.call('sequence.snapshot', {
              sequenceId: active.sequenceId,
              components: true,
            });
            const clipsToDisable: ClipRef[] = [];
            const fallbackMuteOps: ParamWriteOp[] = [];
            for (const cd of plan.cutDisables) {
              const track = afterSnap.audioTracks.find((t) => t.index === cd.trackIndex);
              if (!track) continue;
              for (const cl of track.clips) {
                const cStart = ticksToSeconds(BigInt(cl.startTicks));
                const cEnd = ticksToSeconds(BigInt(cl.endTicks));
                const mid = (cStart + cEnd) / 2;
                const inside = cd.disableRanges.some(
                  (r) =>
                    mid >= r.start - 0.005 &&
                    mid <= r.end + 0.005 &&
                    cEnd > r.start + 0.001 &&
                    cStart < r.end - 0.001,
                );
                if (!inside) continue;
                if (!cd.fallbackMuteByVolume) {
                  clipsToDisable.push(cl.ref);
                } else {
                  const comps =
                    cl.components && cl.components.length > 0
                      ? cl.components
                      : await ctx.host.call('clip.components', { clip: cl.ref, withValues: true });
                  const vol = findVolumeLevelParam(comps);
                  if (vol) {
                    fallbackMuteOps.push({
                      op: 'setStatic',
                      param: {
                        ...cl.ref,
                        componentIndex: vol.component.index,
                        matchName: vol.component.matchName,
                        paramIndex: vol.param.index,
                        displayName: vol.param.displayName,
                      },
                      value: 0,
                    });
                  }
                }
              }
            }
            if (clipsToDisable.length > 0) {
              await ctx.host.call('clip.setDisabled', { clips: clipsToDisable, disabled: true });
            }
            if (fallbackMuteOps.length > 0) {
              await ctx.host.call('param.write', { ops: fallbackMuteOps });
            }
          }

          if (signal.aborted) return 0;
          report.setProgress(0.6);

          // 2. Overlay 1 kHz beep WAVs on dedicated/free track when sound === 'beep'
          if (state.sound === 'beep' && plan.beeps.length > 0 && plan.beepTrackIndex !== null) {
            if (plan.needsNewBeepTrack) {
              await ctx.host.call('sequence.addTracks', { video: 0, audio: 1 });
            }
            rememberedBeepTrackIndex = plan.beepTrackIndex;

            const proj = await ctx.host.call('project.info');
            const dir = ctx.paths.projectMediaDir(proj?.path ?? null, 'Censor');
            await ctx.fs.mkdir(dir);
            const runTag = `${ctx.clock.now()}-${++runCounter}`;

            for (let i = 0; i < plan.beeps.length; i++) {
              if (signal.aborted) break;
              const beep = plan.beeps[i]!;
              const dur = Math.max(0.15, beep.durationSec);
              const wav = generateBeepWav({ durationSec: dur, frequencyHz: 1000, levelDbFs: -14, sampleRate: 48000 });
              const wavPath = ctx.fs.join(dir, `beep-${runTag}-${i + 1}.wav`);
              await ctx.fs.writeBinary(wavPath, wav);
              const imported = await ctx.host.call('project.importFiles', {
                paths: [wavPath],
                binPath: 'Texther/Censor',
              });
              if (imported[0]) {
                await ctx.host.call('clip.place', {
                  sequenceId: active.sequenceId,
                  itemNodeId: imported[0].nodeId,
                  trackType: 'audio',
                  trackIndex: beep.trackIndex,
                  startTicks: beep.startTicks,
                  durationTicks: secondsToTicks(dur, fr, 'nearest').toString(),
                  mode: 'overwrite',
                });
              }
              report.setProgress(0.6 + ((i + 1) / plan.beeps.length) * 0.4);
            }
          } else {
            report.setProgress(1);
          }

          ctx.toast.success(ctx.i18n.t('censor.title'), ctx.i18n.t('censor.hitsCount', { count: enabled.length }));
          return enabled.length;
        },
        { cancellable: true, owner: 'auto-censor' },
      );
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    scan,
    apply,
  };
}
