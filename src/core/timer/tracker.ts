// spec: FEATURES §11.2 (Pure Timer tracking state machine with fake-clock determinism)
import type { AdobeAppId, TimerSession, TimerSettings } from './model';

export interface ActiveSessionState {
  id: string;
  projectKey: string;
  app: AdobeAppId;
  startMs: number;
  endMs: number;
  billable: boolean;
}

export interface TimerTrackerState {
  active: ActiveSessionState | null;
  lastActiveProjectKey: string | null;
  pausedManually: boolean;
  sessions: TimerSession[];
  dirty: boolean;
  lastPersistAtMs: number;
  nextSeq: number;
}

export interface TimerTickInput {
  /** Monotonic / wall clock milliseconds (injected, never Date.now()). */
  nowMs: number;
  /** Currently open saved Premiere project key, or null if none / unsaved. */
  openProjectKey: string | null;
  /** Focused application from helper focus watcher (or 'premiere'/'other' via CEP fallback). */
  focusedApp: AdobeAppId | 'other';
  /** Seconds since last user input. */
  idleSec: number;
}

export interface TimerTickOutcome {
  state: TimerTrackerState;
  event: 'none' | 'opened' | 'extended' | 'merged' | 'closed' | 'switched';
  shouldPersist: boolean;
}

export const PERSIST_CADENCE_MS = 30_000;

export function createTimerTrackerState(
  initialSessions: readonly TimerSession[] = [],
  nowMs = 0,
): TimerTrackerState {
  return {
    active: null,
    lastActiveProjectKey: null,
    pausedManually: false,
    sessions: [...initialSessions],
    dirty: false,
    lastPersistAtMs: nowMs,
    nextSeq: initialSessions.length + 1,
  };
}

export function setManualPause(
  state: TimerTrackerState,
  paused: boolean,
  nowMs: number,
): TimerTickOutcome {
  if (state.pausedManually === paused) {
    return { state, event: 'none', shouldPersist: false };
  }
  if (paused && state.active) {
    const closed = commitActiveSession(state, nowMs);
    return {
      state: { ...closed, pausedManually: true, dirty: true },
      event: 'closed',
      shouldPersist: true,
    };
  }
  return {
    state: { ...state, pausedManually: paused },
    event: 'none',
    shouldPersist: false,
  };
}

export function markTrackerPersisted(state: TimerTrackerState, nowMs: number): TimerTrackerState {
  return {
    ...state,
    dirty: false,
    lastPersistAtMs: nowMs,
  };
}

function commitActiveSession(state: TimerTrackerState, endMs: number): TimerTrackerState {
  if (!state.active) return state;
  const finalEnd = Math.max(state.active.endMs, endMs);
  const finished: TimerSession = {
    id: state.active.id,
    projectKey: state.active.projectKey,
    start: new Date(state.active.startMs).toISOString(),
    end: new Date(finalEnd).toISOString(),
    app: state.active.app,
    source: 'auto',
    billable: state.active.billable,
  };

  // Replace existing session if already pushed, or append
  const idx = state.sessions.findIndex((s) => s.id === finished.id);
  const sessions =
    idx >= 0
      ? state.sessions.map((s, i) => (i === idx ? finished : s))
      : [...state.sessions, finished];

  return {
    ...state,
    active: null,
    sessions,
    dirty: true,
  };
}

function upsertActiveIntoSessions(
  sessions: readonly TimerSession[],
  active: ActiveSessionState,
): TimerSession[] {
  const rec: TimerSession = {
    id: active.id,
    projectKey: active.projectKey,
    start: new Date(active.startMs).toISOString(),
    end: new Date(active.endMs).toISOString(),
    app: active.app,
    source: 'auto',
    billable: active.billable,
  };
  const idx = sessions.findIndex((s) => s.id === active.id);
  if (idx >= 0) {
    return sessions.map((s, i) => (i === idx ? rec : s));
  }
  return [...sessions, rec];
}

function isAdobeApp(app: AdobeAppId | 'other'): app is AdobeAppId {
  return app !== 'other';
}

/**
 * Pure state-machine step driven every 5 s by injected clock (FEATURES §11.2):
 * - Active iff Premiere has a saved project open, focused app is Premiere (or another Adobe app when
 *   `countOtherAdobeApps` is true, attributed to `lastActiveProjectKey`), not idle, and not paused.
 * - Merges consecutive sessions of the same project & app separated by < `mergeGapSec`.
 * - Signals `shouldPersist: true` on session close and every 30 s while active (crash loss <= 30 s).
 */
export function tickTimerTracker(
  prev: TimerTrackerState,
  input: TimerTickInput,
  settings: Pick<TimerSettings, 'idleTimeoutMin' | 'countOtherAdobeApps' | 'mergeGapSec'>,
  persistCadenceMs = PERSIST_CADENCE_MS,
): TimerTickOutcome {
  const { nowMs, openProjectKey, focusedApp, idleSec } = input;
  const idleLimitSec = settings.idleTimeoutMin * 60;
  const isIdle = idleSec >= idleLimitSec;

  const lastActiveProjectKey = openProjectKey ?? prev.lastActiveProjectKey;

  let targetProjectKey: string | null = null;
  let targetApp: AdobeAppId | null = null;

  if (!prev.pausedManually && !isIdle && openProjectKey !== null) {
    if (focusedApp === 'premiere') {
      targetProjectKey = openProjectKey;
      targetApp = 'premiere';
    } else if (settings.countOtherAdobeApps && isAdobeApp(focusedApp) && lastActiveProjectKey) {
      targetProjectKey = lastActiveProjectKey;
      targetApp = focusedApp;
    }
  }

  // Case 1: Should NOT be active
  if (!targetProjectKey || !targetApp) {
    if (!prev.active) {
      const nextState =
        lastActiveProjectKey !== prev.lastActiveProjectKey
          ? { ...prev, lastActiveProjectKey }
          : prev;
      return { state: nextState, event: 'none', shouldPersist: false };
    }
    const closed = commitActiveSession(
      { ...prev, lastActiveProjectKey },
      // When pausing due to idle, do not include the idle time beyond last active end
      isIdle ? prev.active.endMs : nowMs,
    );
    return {
      state: closed,
      event: 'closed',
      shouldPersist: true,
    };
  }

  // Case 2: Already active on the same project & app -> extend
  if (
    prev.active &&
    prev.active.projectKey === targetProjectKey &&
    prev.active.app === targetApp
  ) {
    const updatedActive: ActiveSessionState = {
      ...prev.active,
      endMs: Math.max(prev.active.endMs, nowMs),
    };
    const sessions = upsertActiveIntoSessions(prev.sessions, updatedActive);
    const shouldPersist = nowMs - prev.lastPersistAtMs >= persistCadenceMs;
    return {
      state: {
        ...prev,
        active: updatedActive,
        lastActiveProjectKey,
        sessions,
        dirty: true,
      },
      event: 'extended',
      shouldPersist,
    };
  }

  // Case 3: Active on a DIFFERENT project or app -> close previous, then open/merge new
  let baseState = prev;
  let switched = false;
  if (prev.active) {
    baseState = commitActiveSession(prev, nowMs);
    switched = true;
  }

  // Check if the most recent closed session matches project & app within mergeGapSec
  const mergeGapMs = Math.max(0, settings.mergeGapSec) * 1000;
  const lastSession = baseState.sessions[baseState.sessions.length - 1];
  if (
    lastSession &&
    lastSession.source === 'auto' &&
    lastSession.projectKey === targetProjectKey &&
    lastSession.app === targetApp
  ) {
    const lastEndMs = Date.parse(lastSession.end);
    const lastStartMs = Date.parse(lastSession.start);
    if (Number.isFinite(lastEndMs) && nowMs - lastEndMs <= mergeGapMs) {
      const resumed: ActiveSessionState = {
        id: lastSession.id,
        projectKey: targetProjectKey,
        app: targetApp,
        startMs: lastStartMs,
        endMs: Math.max(lastEndMs, nowMs),
        billable: lastSession.billable,
      };
      const sessions = upsertActiveIntoSessions(baseState.sessions, resumed);
      return {
        state: {
          ...baseState,
          active: resumed,
          lastActiveProjectKey,
          sessions,
          dirty: true,
        },
        event: switched ? 'switched' : 'merged',
        shouldPersist: switched || nowMs - baseState.lastPersistAtMs >= persistCadenceMs,
      };
    }
  }

  // Open a brand new session
  const id = `ts_${baseState.nextSeq.toString(36)}`;
  const active: ActiveSessionState = {
    id,
    projectKey: targetProjectKey,
    app: targetApp,
    startMs: nowMs,
    endMs: nowMs,
    billable: true,
  };
  const sessions = upsertActiveIntoSessions(baseState.sessions, active);
  return {
    state: {
      ...baseState,
      active,
      lastActiveProjectKey,
      sessions,
      dirty: true,
      nextSeq: baseState.nextSeq + 1,
    },
    event: switched ? 'switched' : 'opened',
    shouldPersist: switched || nowMs - baseState.lastPersistAtMs >= persistCadenceMs,
  };
}

/** Closes any running session cleanly (e.g. on Premiere quit). */
export function flushTimerTracker(state: TimerTrackerState, nowMs: number): TimerTrackerState {
  if (!state.active) return state;
  return commitActiveSession(state, nowMs);
}
