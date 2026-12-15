// spec: FEATURES §9 (Auto Censor tab state)
import { type CensorHit } from '../../../core/censor/match';

export interface CensorState {
  language: string;
  method: 'volume' | 'cut';
  sound: 'beep' | 'silence';
  hits: CensorHit[];
  disabledHitIndices: number[];
  busy: boolean;
}

export type CensorAction =
  | { type: 'setLanguage'; language: string }
  | { type: 'setMethod'; method: 'volume' | 'cut' }
  | { type: 'setSound'; sound: 'beep' | 'silence' }
  | { type: 'setHits'; hits: CensorHit[] }
  | { type: 'toggleHit'; index: number }
  | { type: 'setBusy'; busy: boolean };

export function createInitialCensorState(): CensorState {
  return {
    language: 'pl',
    method: 'volume',
    sound: 'beep',
    hits: [],
    disabledHitIndices: [],
    busy: false,
  };
}

export function reduceCensorState(state: CensorState, action: CensorAction): CensorState {
  switch (action.type) {
    case 'setLanguage':
      return { ...state, language: action.language };
    case 'setMethod':
      return { ...state, method: action.method };
    case 'setSound':
      return { ...state, sound: action.sound };
    case 'setHits':
      return { ...state, hits: action.hits, disabledHitIndices: [] };
    case 'toggleHit': {
      const exists = state.disabledHitIndices.includes(action.index);
      const next = exists
        ? state.disabledHitIndices.filter((i) => i !== action.index)
        : [...state.disabledHitIndices, action.index];
      return { ...state, disabledHitIndices: next };
    }
    case 'setBusy':
      return { ...state, busy: action.busy };
  }
}
