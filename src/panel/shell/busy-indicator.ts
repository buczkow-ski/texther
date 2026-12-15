// spec: FEATURES §P.4, UI_DESIGN §5 (Busy Indicator: Off | Banner | Glow + AbortController + cancel)
import { type BusyState, type EventBus } from '../../bridge/bus-events';
import { createButton } from '../components/controls';
import { createProgress } from '../components/overlays';
import { type I18n } from '../i18n/index';
import { type BusyController, type BusyProgressReporter, type BusyRunOptions, type ToastController } from '../modules/types';

export type BusyMode = 'off' | 'banner' | 'glow';

export interface BusyIndicatorHandle {
  bannerEl: HTMLElement;
  glowLineEl: HTMLElement;
  controller: BusyController;
  setMode(mode: BusyMode): void;
  setI18n(i18n: I18n): void;
  renderState(state: BusyState): void;
  destroy(): void;
}

export function createBusyIndicator(opts: {
  appEl: HTMLElement;
  bus: EventBus;
  toast: ToastController;
  i18n: I18n;
  initialMode: BusyMode;
}): BusyIndicatorHandle {
  let mode: BusyMode = opts.initialMode;
  let i18n = opts.i18n;
  let nextRunId = 1;
  const activeRuns = new Map<number, { id: number; abort: AbortController; state: BusyState }>();
  let currentState: BusyState = { active: false, label: '', cancellable: false, owner: 'system' };

  const getTopRun = (): { id: number; abort: AbortController; state: BusyState } | undefined => {
    let top: { id: number; abort: AbortController; state: BusyState } | undefined;
    for (const entry of activeRuns.values()) {
      top = entry;
    }
    return top;
  };

  const bannerEl = document.createElement('div');
  bannerEl.className = 'tx-busy-banner';
  bannerEl.style.display = 'none';
  bannerEl.setAttribute('role', 'status');
  bannerEl.setAttribute('aria-live', 'polite');

  const labelEl = document.createElement('span');
  labelEl.className = 'tx-label';
  const progressComp = createProgress({ value: 0 });
  progressComp.el.classList.add('tx-busy-banner__bar');
  const stageEl = document.createElement('span');
  stageEl.className = 'tx-caption';
  const cancelBtn = createButton({
    label: i18n.t('common.cancel'),
    variant: 'ghost',
    onClick: () => controller.cancelCurrent(),
  });
  bannerEl.append(labelEl, progressComp.el, stageEl, cancelBtn.el);

  const glowLineEl = document.createElement('div');
  glowLineEl.className = 'tx-glow-line';
  glowLineEl.style.width = '0%';
  glowLineEl.style.display = 'none';

  const applyView = (): void => {
    const active = currentState.active;
    if (!active || mode === 'off') {
      bannerEl.style.display = 'none';
      glowLineEl.style.display = 'none';
      opts.appEl.classList.remove('tx-app--busy-glow');
      return;
    }

    const pct = currentState.progress ?? 0;
    if (mode === 'banner') {
      opts.appEl.classList.remove('tx-app--busy-glow');
      glowLineEl.style.display = 'none';
      bannerEl.style.display = '';
      bannerEl.classList.toggle('tx-busy-banner--error', Boolean(currentState.error));
      const prefix = currentState.owner === 'mcp' && currentState.clientTitle ? `${currentState.clientTitle}: ` : '';
      labelEl.textContent = `${prefix}${currentState.label}`;
      progressComp.update({ value: pct });
      stageEl.textContent = currentState.stage ?? `${Math.round(pct * 100)}%`;
      cancelBtn.el.style.display = currentState.cancellable ? '' : 'none';
      cancelBtn.update({ label: i18n.t('common.cancel') });
    } else {
      bannerEl.style.display = 'none';
      opts.appEl.classList.add('tx-app--busy-glow');
      glowLineEl.style.display = '';
      glowLineEl.style.width = `${Math.max(4, Math.round(pct * 100))}%`;
    }
  };

  const unsub = opts.bus.on('com.texther.busy', (state) => {
    if (!state.active && activeRuns.size > 0) {
      const top = getTopRun();
      if (top) {
        currentState = top.state;
        applyView();
        return;
      }
    }
    currentState = state;
    applyView();
  });

  const controller: BusyController = {
    async run<T>(
      label: string,
      fn: (signal: AbortSignal, report: BusyProgressReporter) => Promise<T>,
      runOpts?: BusyRunOptions,
    ): Promise<T> {
      const runId = nextRunId++;
      const ac = new AbortController();
      const base: BusyState = {
        active: true,
        label,
        progress: 0,
        cancellable: runOpts?.cancellable ?? true,
        owner: runOpts?.owner ?? 'system',
        ...(runOpts?.jobId ? { jobId: runOpts.jobId } : {}),
      };
      const entry = { id: runId, abort: ac, state: base };
      activeRuns.set(runId, entry);
      opts.bus.emit('com.texther.busy', entry.state);

      const reporter: BusyProgressReporter = {
        setProgress(progress, stage, etaMs) {
          const cur = activeRuns.get(runId);
          if (!cur) return;
          cur.state = {
            ...cur.state,
            active: true,
            progress,
            ...(stage !== undefined ? { stage } : {}),
            ...(etaMs !== undefined ? { etaMs } : {}),
          };
          if (getTopRun()?.id === runId) {
            opts.bus.emit('com.texther.busy', cur.state);
          }
        },
        setLabel(nextLabel) {
          const cur = activeRuns.get(runId);
          if (!cur) return;
          cur.state = { ...cur.state, active: true, label: nextLabel };
          if (getTopRun()?.id === runId) {
            opts.bus.emit('com.texther.busy', cur.state);
          }
        },
      };

      try {
        const res = await fn(ac.signal, reporter);
        activeRuns.delete(runId);
        const remaining = getTopRun();
        if (remaining) {
          opts.bus.emit('com.texther.busy', remaining.state);
        } else {
          opts.bus.emit('com.texther.busy', { active: false, label: '', cancellable: false, owner: base.owner });
        }
        return res;
      } catch (err) {
        activeRuns.delete(runId);
        const msg = err instanceof Error ? err.message : String(err);
        if (!ac.signal.aborted) {
          opts.toast.error(label, msg);
        }
        const remaining = getTopRun();
        if (remaining) {
          opts.bus.emit('com.texther.busy', remaining.state);
        } else {
          opts.bus.emit('com.texther.busy', {
            active: false,
            label: msg,
            cancellable: false,
            owner: base.owner,
            error: true,
          });
        }
        throw err;
      }
    },
    cancelCurrent(): void {
      getTopRun()?.abort.abort();
    },
    isBusy(): boolean {
      return activeRuns.size > 0 || currentState.active;
    },
  };

  return {
    bannerEl,
    glowLineEl,
    controller,
    setMode(next) {
      mode = next;
      applyView();
    },
    setI18n(next) {
      i18n = next;
      applyView();
    },
    renderState(state) {
      currentState = state;
      applyView();
    },
    destroy() {
      unsub();
    },
  };
}
