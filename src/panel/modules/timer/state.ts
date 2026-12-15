// spec: FEATURES §11 (Timer tab state)
import { createEmptyTimerDb, type TimerDb } from '../../../core/timer/model';
import { type DateRangePreset } from '../../../core/timer/reports';

export type TimerSubtab = 'today' | 'projects' | 'clients' | 'reports';

export interface TimerState {
  subtab: TimerSubtab;
  streamerMode: boolean;
  db: TimerDb;
  activeProjectKey: string | null;
  paused: boolean;
  reportPreset: DateRangePreset;
  lastExportCsv: string | null;
}

export type TimerAction =
  | { type: 'setSubtab'; subtab: TimerSubtab }
  | { type: 'setStreamerMode'; value: boolean }
  | { type: 'setDb'; db: TimerDb }
  | { type: 'setActiveStatus'; activeProjectKey: string | null; paused: boolean }
  | { type: 'setReportPreset'; preset: DateRangePreset }
  | { type: 'setLastExportCsv'; csv: string };

export function createInitialTimerState(): TimerState {
  return {
    subtab: 'today',
    streamerMode: false,
    db: createEmptyTimerDb(),
    activeProjectKey: null,
    paused: false,
    reportPreset: 'all',
    lastExportCsv: null,
  };
}

export function reduceTimerState(state: TimerState, action: TimerAction): TimerState {
  switch (action.type) {
    case 'setSubtab':
      return { ...state, subtab: action.subtab };
    case 'setStreamerMode':
      return { ...state, streamerMode: action.value };
    case 'setDb':
      return { ...state, db: action.db };
    case 'setActiveStatus':
      return { ...state, activeProjectKey: action.activeProjectKey, paused: action.paused };
    case 'setReportPreset':
      return { ...state, reportPreset: action.preset };
    case 'setLastExportCsv':
      return { ...state, lastExportCsv: action.csv };
  }
}
