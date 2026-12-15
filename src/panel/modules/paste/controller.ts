// spec: FEATURES §10 (Paste Image controller: clipboard PNG -> free track -> Fit/Fill scale)
import { type ComponentInfo, type ParamInfo } from '../../../bridge/host-types';
import { computeFitTransform } from '../../../core/paste/fit';
import { allocateVideoTrack } from '../../../core/paste/track-alloc';
import { isMotionComponent } from '../../../core/premiere/effect-names';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks } from '../../../core/time/ticks';
import { type ToolContext } from '../types';
import {
  createInitialPasteState,
  reducePasteState,
  type PasteAction,
  type PasteState,
} from './state';

const MOTION_SCALE_ALIASES = new Set([
  'scale',
  'skala',
  'skalowanie',
  'skalieren',
  'échelle',
  'echelle',
  'escala',
  'scala',
]);

function findMotionScaleParam(
  components: readonly ComponentInfo[],
): { motion: ComponentInfo; scaleParam: ParamInfo } | null {
  const motion = components.find((c) => isMotionComponent(c.matchName, c.displayName));
  if (!motion || motion.params.length === 0) return null;
  const byAlias = motion.params.find((p) => MOTION_SCALE_ALIASES.has(p.displayName.trim().toLowerCase()));
  const scaleParam = byAlias ?? motion.params.find((p) => p.index === 1) ?? motion.params[1];
  if (!scaleParam) return null;
  return { motion, scaleParam };
}

export interface PasteController {
  getState(): PasteState;
  dispatch(action: PasteAction): void;
  subscribe(fn: () => void): () => void;
  setSmartPasteWin(enabled: boolean): Promise<void>;
  pasteFromClipboard(): Promise<boolean>;
}

export function createPasteController(ctx: ToolContext): PasteController {
  const persistedSmartPaste = ctx.settings.get<boolean>('hotkeys.smartPasteWin');
  let state: PasteState = {
    ...createInitialPasteState(),
    smartPasteWin: typeof persistedSmartPaste === 'boolean' ? persistedSmartPaste : true,
  };
  let running = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: PasteAction): void => {
    state = reducePasteState(state, action);
    notify();
  };

  const ensureHelperReady = async (): Promise<void> => {
    if (ctx.helper.status().state === 'ready') return;
    try {
      await ctx.helper.models();
    } catch {
      await ctx.helper.start();
    }
  };

  const setSmartPasteWin = async (enabled: boolean): Promise<void> => {
    dispatch({ type: 'setSmartPasteWin', value: enabled });
    try {
      await ctx.settings.set('hotkeys.smartPasteWin', enabled);
    } catch {
      // ignore storage write error in degraded env
    }
    try {
      await ensureHelperReady();
      await ctx.helper.setSmartPaste(enabled, 'Ctrl+V');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ctx.toast.warning(ctx.i18n.t('paste.title'), msg);
    }
  };

  const pasteFromClipboard = async (): Promise<boolean> => {
    if (running) return false;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('paste.run'),
        async () => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return false;
          }
          const proj = await ctx.host.call('project.info');
          const dir = ctx.paths.projectMediaDir(proj?.path ?? null, 'Pastes');
          await ctx.fs.mkdir(dir);
          await ensureHelperReady();
          const img = await ctx.helper.clipboardImage(dir, `paste-${ctx.clock.now()}`);
          if (!img) {
            ctx.toast.warning(ctx.i18n.t('paste.noImage'));
            return false;
          }
          const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
          const fr = frameRateFromWire(snap.sequence.frameRate);
          const startTicks = BigInt(snap.playheadTicks);
          const durTicks = secondsToTicks(state.durationSec, fr, 'nearest');
          const endTicks = startTicks + durTicks;

          const alloc = allocateVideoTrack(
            snap.videoTracks.map((t) => ({
              index: t.index,
              locked: t.locked,
              clips: t.clips.map((c) => ({ startTicks: BigInt(c.startTicks), endTicks: BigInt(c.endTicks) })),
            })),
            startTicks,
            endTicks,
          );
          if (alloc.needsNewTrack) {
            await ctx.host.call('sequence.addTracks', { video: 1, audio: 0 });
          }
          const imported = await ctx.host.call('project.importFiles', {
            paths: [img.path],
            binPath: 'Texther/Pastes',
          });
          if (imported[0]) {
            const placed = await ctx.host.call('clip.place', {
              sequenceId: active.sequenceId,
              itemNodeId: imported[0].nodeId,
              trackType: 'video',
              trackIndex: alloc.trackIndex,
              startTicks: startTicks.toString(),
              durationTicks: durTicks.toString(),
              mode: 'overwrite',
            });
            const fit = computeFitTransform(
              { width: img.width, height: img.height },
              { width: snap.sequence.width, height: snap.sequence.height },
              state.fitMode,
            );
            if (state.fitMode !== 'none' && Number.isFinite(fit.scalePercent)) {
              const comps = await ctx.host.call('clip.components', { clip: placed, withValues: false });
              const found = findMotionScaleParam(comps);
              if (found) {
                await ctx.host.call('param.write', {
                  ops: [
                    {
                      op: 'setStatic',
                      param: {
                        ...placed,
                        componentIndex: found.motion.index,
                        matchName: found.motion.matchName,
                        paramIndex: found.scaleParam.index,
                        displayName: found.scaleParam.displayName,
                      },
                      value: fit.scalePercent,
                    },
                  ],
                });
              }
            }
          }
          dispatch({ type: 'setLastPath', path: img.path });
          ctx.toast.success(ctx.i18n.t('paste.title'));
          return true;
        },
        { owner: 'paste-image' },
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
    setSmartPasteWin,
    pasteFromClipboard,
  };
}
