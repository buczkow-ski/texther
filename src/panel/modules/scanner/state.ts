// spec: FEATURES §13 (Scanner tab state)
import { type ScannerFinding } from '../../../core/scanner/checks/index';

export interface ScannerState {
  scanned: boolean;
  findings: ScannerFinding[];
  busy: boolean;
}

export type ScannerAction =
  | { type: 'setFindings'; findings: ScannerFinding[] }
  | { type: 'setBusy'; busy: boolean }
  | { type: 'reset' };

export function createInitialScannerState(): ScannerState {
  return {
    scanned: false,
    findings: [],
    busy: false,
  };
}

export function reduceScannerState(state: ScannerState, action: ScannerAction): ScannerState {
  switch (action.type) {
    case 'setFindings':
      return { ...state, scanned: true, findings: action.findings };
    case 'setBusy':
      return { ...state, busy: action.busy };
    case 'reset':
      return { ...state, scanned: false, findings: [] };
  }
}
