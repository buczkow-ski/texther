// spec: FEATURES §8 (Cut Silence tab state)
import { type TimeSpanSec } from '../../../core/model/ids';

export interface CutSilenceState {
  thresholdDb: number;
  minSilenceMs: number;
  workOnCopy: boolean;
  peaks: number[];
  cuts: TimeSpanSec[];
  removedSec: number;
  durationSec: number;
  busy: boolean;
}

export type CutSilenceAction =
  | { type: 'setThresholdDb'; value: number }
  | { type: 'setMinSilenceMs'; value: number }
  | { type: 'setWorkOnCopy'; value: boolean }
  | { type: 'setAnalysis'; peaks: number[]; cuts: TimeSpanSec[]; removedSec: number; durationSec?: number }
  | { type: 'setBusy'; busy: boolean };

export function createInitialCutSilenceState(): CutSilenceState {
  return {
    thresholdDb: -34,
    minSilenceMs: 450,
    workOnCopy: true,
    peaks: [],
    cuts: [],
    removedSec: 0,
    durationSec: 0,
    busy: false,
  };
}

export function reduceCutSilenceState(state: CutSilenceState, action: CutSilenceAction): CutSilenceState {
  switch (action.type) {
    case 'setThresholdDb':
      return { ...state, thresholdDb: Math.max(-60, Math.min(-6, action.value)) };
    case 'setMinSilenceMs':
      return { ...state, minSilenceMs: Math.max(100, Math.min(3000, action.value)) };
    case 'setWorkOnCopy':
      return { ...state, workOnCopy: action.value };
    case 'setAnalysis':
      return {
        ...state,
        peaks: action.peaks,
        cuts: action.cuts,
        removedSec: action.removedSec,
        durationSec: action.durationSec ?? state.durationSec,
      };
    case 'setBusy':
      return { ...state, busy: action.busy };
  }
}
