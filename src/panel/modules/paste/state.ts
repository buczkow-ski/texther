// spec: FEATURES §10 (Paste Image tab state)
export type PasteFitMode = 'none' | 'fit' | 'fill';

export interface PasteState {
  fitMode: PasteFitMode;
  durationSec: number;
  smartPasteWin: boolean;
  lastPath: string | null;
  busy: boolean;
}

export type PasteAction =
  | { type: 'setFitMode'; mode: PasteFitMode }
  | { type: 'setDurationSec'; sec: number }
  | { type: 'setSmartPasteWin'; value: boolean }
  | { type: 'setLastPath'; path: string | null }
  | { type: 'setBusy'; busy: boolean };

export function createInitialPasteState(): PasteState {
  return {
    fitMode: 'fit',
    durationSec: 5,
    smartPasteWin: true,
    lastPath: null,
    busy: false,
  };
}

export function reducePasteState(state: PasteState, action: PasteAction): PasteState {
  switch (action.type) {
    case 'setFitMode':
      return { ...state, fitMode: action.mode };
    case 'setDurationSec':
      return { ...state, durationSec: Math.max(0.5, Math.min(60, action.sec)) };
    case 'setSmartPasteWin':
      return { ...state, smartPasteWin: action.value };
    case 'setLastPath':
      return { ...state, lastPath: action.path };
    case 'setBusy':
      return { ...state, busy: action.busy };
  }
}
