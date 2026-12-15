// spec: FEATURES §11, LOCALIZATION §4 (Timer controller: live bus updates, client/project rate CRUD, CSV Standard & Polish Excel `;` export)
import { exportTimerCsv, type TimerCsvVariant } from '../../../core/timer/csv';
import { type CurrencyCode } from '../../../core/timer/currencies';
import {
  createEmptyTimerDb,
  validateTimerDb,
  type Rate,
  type TimerClient,
  type TimerDb,
} from '../../../core/timer/model';
import { buildTimerReport } from '../../../core/timer/reports';
import { createId } from '../../../core/util/ids';
import { type ToolContext } from '../types';
import {
  createInitialTimerState,
  reduceTimerState,
  type TimerAction,
  type TimerState,
} from './state';

export interface TimerUpdatedEventPayload {
  db?: TimerDb;
  activeProjectKey?: string | null;
  paused?: boolean;
  tracking?: boolean;
}

export interface TimerController {
  getState(): TimerState;
  dispatch(action: TimerAction): void;
  subscribe(fn: () => void): () => void;
  load(): Promise<void>;
  togglePause(): void;
  addClient(name: string, rateAmount?: number | null, currency?: CurrencyCode): Promise<TimerClient | null>;
  deleteClient(clientId: string): Promise<void>;
  updateProjectMeta(
    projectKey: string,
    patch: {
      clientId?: string | null;
      rateAmount?: number | null;
      currency?: CurrencyCode;
      per?: Rate['per'];
    },
  ): Promise<void>;
  exportCsv(variant: TimerCsvVariant): Promise<string>;
  getNowMs(): number;
  destroy(): void;
}

export function createTimerController(ctx: ToolContext): TimerController {
  let state = createInitialTimerState();
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const emitAnyBus = ctx.bus.emit as (type: string, payload: unknown) => void;
  const onAnyBus = ctx.bus.on as (type: string, handler: (payload: unknown) => void) => () => void;

  const dispatch = (action: TimerAction): void => {
    state = reduceTimerState(state, action);
    notify();
  };

  const persistDb = async (nextDb: TimerDb): Promise<void> => {
    await ctx.store.writeJson('timer/db.json', nextDb);
    dispatch({ type: 'setDb', db: nextDb });
    emitAnyBus('com.texther.timer.db.changed', { db: nextDb });
  };

  const load = async (): Promise<void> => {
    const raw = await ctx.store.readJson<unknown>('timer/db.json', () =>
      createEmptyTimerDb(ctx.i18n.locale === 'pl' ? 'pl-PL' : 'en-US'),
    );
    const validated = validateTimerDb(raw);
    const db = validated.ok
      ? validated.value
      : createEmptyTimerDb(ctx.i18n.locale === 'pl' ? 'pl-PL' : 'en-US');

    let activeProjectKey = state.activeProjectKey;
    if (!activeProjectKey) {
      try {
        const info = await ctx.host.call('project.info');
        activeProjectKey = info?.path ?? info?.name ?? null;
      } catch {
        // ignore if host unavailable
      }
    }
    state = { ...state, db, activeProjectKey };
    notify();
  };

  const unsubTimer = onAnyBus('com.texther.timer.updated', (raw) => {
    const ev = raw as TimerUpdatedEventPayload | null;
    if (!ev || typeof ev !== 'object') return;
    let next = state;
    if (ev.db) {
      const validated = validateTimerDb(ev.db);
      if (validated.ok) {
        next = { ...next, db: validated.value };
      }
    }
    if (ev.activeProjectKey !== undefined || ev.paused !== undefined) {
      next = {
        ...next,
        activeProjectKey: ev.activeProjectKey !== undefined ? ev.activeProjectKey : next.activeProjectKey,
        paused: ev.paused !== undefined ? ev.paused : next.paused,
      };
    }
    state = next;
    notify();
  });

  const togglePause = (): void => {
    const nextPaused = !state.paused;
    dispatch({ type: 'setActiveStatus', activeProjectKey: state.activeProjectKey, paused: nextPaused });
    emitAnyBus('com.texther.timer.toggle', { paused: nextPaused });
  };

  const addClient = async (
    name: string,
    rateAmount?: number | null,
    currency?: CurrencyCode,
  ): Promise<TimerClient | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const cur: CurrencyCode = currency ?? state.db.settings.defaultCurrency;
    const hasRate = typeof rateAmount === 'number' && Number.isFinite(rateAmount) && rateAmount >= 0;
    const client: TimerClient = {
      id: createId('cli'),
      name: trimmed,
      color: 'accent',
      archived: false,
      ...(hasRate ? { defaultRate: { amount: rateAmount, currency: cur, per: 'hour' as const } } : {}),
    };
    const nextDb: TimerDb = {
      ...state.db,
      clients: [...state.db.clients, client],
    };
    await persistDb(nextDb);
    ctx.toast.success(ctx.i18n.t('timer.clients'), client.name);
    return client;
  };

  const deleteClient = async (clientId: string): Promise<void> => {
    const nextDb: TimerDb = {
      ...state.db,
      clients: state.db.clients.filter((c) => c.id !== clientId),
      projects: state.db.projects.map((p) => {
        if (p.clientId !== clientId) return p;
        const copy = { ...p };
        delete copy.clientId;
        return copy;
      }),
    };
    await persistDb(nextDb);
  };

  const updateProjectMeta = async (
    projectKey: string,
    patch: {
      clientId?: string | null;
      rateAmount?: number | null;
      currency?: CurrencyCode;
      per?: Rate['per'];
    },
  ): Promise<void> => {
    const exists = state.db.projects.some((p) => p.key === projectKey);
    if (!exists) return;
    const nextProjects = state.db.projects.map((p) => {
      if (p.key !== projectKey) return p;
      const next = { ...p };
      if (patch.clientId !== undefined) {
        if (patch.clientId) next.clientId = patch.clientId;
        else delete next.clientId;
      }
      if (patch.rateAmount !== undefined) {
        if (patch.rateAmount !== null && Number.isFinite(patch.rateAmount) && patch.rateAmount >= 0) {
          next.rate = {
            amount: patch.rateAmount,
            currency: patch.currency ?? next.rate?.currency ?? state.db.settings.defaultCurrency,
            per: patch.per ?? next.rate?.per ?? 'hour',
          };
        } else {
          delete next.rate;
        }
      }
      return next;
    });
    const nextDb: TimerDb = { ...state.db, projects: nextProjects };
    await persistDb(nextDb);
    ctx.toast.success(ctx.i18n.t('common.save'));
  };

  const exportCsv = async (variant: TimerCsvVariant): Promise<string> => {
    const report = buildTimerReport(
      state.db,
      { preset: state.reportPreset },
      { nowMs: ctx.clock.now() },
    );
    const csv = exportTimerCsv(report, { variant, streamerMode: state.streamerMode });
    dispatch({ type: 'setLastExportCsv', csv });
    const outPath = ctx.fs.join(ctx.paths.cacheDir, `texther-timer-${variant}.csv`);
    await ctx.fs.mkdir(ctx.paths.cacheDir);
    await ctx.fs.writeText(outPath, csv);
    ctx.toast.success(ctx.i18n.t('common.export'), outPath);
    return csv;
  };

  void load().catch(() => {});

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    load,
    togglePause,
    addClient,
    deleteClient,
    updateProjectMeta,
    exportCsv,
    getNowMs: () => ctx.clock.now(),
    destroy() {
      unsubTimer();
    },
  };
}
