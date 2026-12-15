// spec: FEATURES §8 (Cut Silence controller: analyze envelope via helper + planCuts + razor/removeRanges)
import { planCuts } from '../../../core/silence/plan';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { type ToolContext } from '../types';
import {
  createInitialCutSilenceState,
  reduceCutSilenceState,
  type CutSilenceAction,
  type CutSilenceState,
} from './state';

export interface CutSilenceController {
  getState(): CutSilenceState;
  dispatch(action: CutSilenceAction): void;
  subscribe(fn: () => void): () => void;
  analyze(): Promise<number>;
  apply(): Promise<number>;
}

export function createCutSilenceController(ctx: ToolContext): CutSilenceController {
  let state = createInitialCutSilenceState();
  let running = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: CutSilenceAction): void => {
    state = reduceCutSilenceState(state, action);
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

  const analyze = async (): Promise<number> => {
    if (running) return 0;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('silence.analyze'),
        async (signal, report) => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return 0;
          }
          const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
          if (signal.aborted) return 0;
          const fr = frameRateFromWire(snap.sequence.frameRate);
          const edl = await ctx.host.call('audio.edl', {
            sequenceId: active.sequenceId,
            tracks: 'unmuted',
            range: { startTicks: '0', endTicks: snap.sequence.endTicks },
          });
          if (signal.aborted) return 0;
          await ensureHelperReady();
          if (signal.aborted) return 0;

          const job = await ctx.helper.silence({
            audio: { kind: 'edl', edl },
            thresholdDb: state.thresholdDb,
            minSilenceMs: state.minSilenceMs,
            hopMs: 10,
            detectBreaths: false,
            breathMinMs: 120,
            breathMaxMs: 800,
            useVad: true,
          });

          const onAbort = (): void => {
            void job.cancel().catch(() => {});
          };
          signal.addEventListener('abort', onAbort, { once: true });
          const unsubProg = job.progress$.subscribe((p) => {
            report.setProgress(p.progress, p.stage, p.etaMs);
          });

          let sil;
          try {
            sil = await job.result;
          } finally {
            unsubProg();
            signal.removeEventListener('abort', onAbort);
          }

          if (signal.aborted) return 0;

          const seqDurationSec = ticksToSeconds(BigInt(snap.sequence.endTicks));
          const plan = planCuts(sil.ranges, {
            paddingBeforeMs: 60,
            paddingAfterMs: 80,
            minCutMs: 120,
            keepShorterThanMs: 0,
            breathAction: 'mark',
            frameRate: fr,
            range: { start: 0, end: seqDurationSec },
          });
          const peaks = sil.envelope.db.map((db) => Math.max(0, Math.min(1, (db + 60) / 60)));
          const durationSec = Math.max(
            seqDurationSec,
            sil.durationSec || 0,
            sil.envelope.db.length * ((sil.envelope.hopMs || 10) / 1000),
          );
          dispatch({ type: 'setAnalysis', peaks, cuts: plan.cuts, removedSec: plan.removedSec, durationSec });
          return plan.cuts.length;
        },
        { cancellable: true, owner: 'cut-silence' },
      );
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  const apply = async (): Promise<number> => {
    if (running || state.cuts.length === 0) return 0;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('silence.apply'),
        async (signal, report) => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return 0;
          }
          const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
          const fr = frameRateFromWire(snap.sequence.frameRate);
          let targetSeqId = active.sequenceId;
          if (state.workOnCopy) {
            report.setProgress(0.2);
            const cloned = await ctx.host.call('sequence.clone', {
              sequenceId: active.sequenceId,
              nameSuffix: ' (Cut Silence)',
            });
            targetSeqId = cloned.sequenceId;
            await ctx.host.call('sequence.open', { sequenceId: targetSeqId });
          }
          if (signal.aborted) return 0;
          report.setProgress(0.5);
          const res = await ctx.host.call('clip.removeRanges', {
            sequenceId: targetSeqId,
            ranges: state.cuts.map((c) => ({
              startTicks: secondsToTicks(c.start, fr, 'nearest').toString(),
              endTicks: secondsToTicks(c.end, fr, 'nearest').toString(),
            })),
            tracks: 'all',
            ripple: true,
          });
          report.setProgress(1);
          ctx.toast.success(
            ctx.i18n.t('silence.title'),
            ctx.i18n.t('silence.cutSummary', { count: state.cuts.length, duration: `${state.removedSec.toFixed(1)}s` }),
          );
          return res.removed;
        },
        { cancellable: true, owner: 'cut-silence' },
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
    analyze,
    apply,
  };
}
