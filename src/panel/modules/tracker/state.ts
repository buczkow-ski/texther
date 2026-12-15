// spec: FEATURES §13 (Tracker tab state)
export type TrackerMode = 'point' | 'stabilize' | 'planar';

export interface TrackerState {
  mode: TrackerMode;
  point: [number, number];
  smoothing: number;
  maxZoomPct: number;
  trackedFrameCount: number;
  frameDataUrl: string | null;
  frameWidth: number;
  frameHeight: number;
  busy: boolean;
}

export type TrackerAction =
  | { type: 'setMode'; mode: TrackerMode }
  | { type: 'setPoint'; point: [number, number] }
  | { type: 'setSmoothing'; smoothing: number }
  | { type: 'setMaxZoomPct'; maxZoomPct: number }
  | { type: 'setTrackedFrames'; count: number }
  | { type: 'setFrame'; dataUrl: string | null; width?: number; height?: number }
  | { type: 'setBusy'; busy: boolean };

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

export function createInitialTrackerState(): TrackerState {
  return {
    mode: 'point',
    point: [0.5, 0.5],
    smoothing: 3,
    maxZoomPct: 120,
    trackedFrameCount: 0,
    frameDataUrl: null,
    frameWidth: 320,
    frameHeight: 180,
    busy: false,
  };
}

export function reduceTrackerState(state: TrackerState, action: TrackerAction): TrackerState {
  switch (action.type) {
    case 'setMode':
      return { ...state, mode: action.mode };
    case 'setPoint':
      return { ...state, point: [clamp01(action.point[0]), clamp01(action.point[1])] };
    case 'setSmoothing':
      return { ...state, smoothing: Math.max(1, Math.min(15, action.smoothing)) };
    case 'setMaxZoomPct':
      return { ...state, maxZoomPct: Math.max(100, Math.min(200, action.maxZoomPct)) };
    case 'setTrackedFrames':
      return { ...state, trackedFrameCount: Math.max(0, action.count) };
    case 'setFrame':
      return {
        ...state,
        frameDataUrl: action.dataUrl,
        frameWidth: action.width && action.width > 0 ? action.width : state.frameWidth,
        frameHeight: action.height && action.height > 0 ? action.height : state.frameHeight,
      };
    case 'setBusy':
      return { ...state, busy: action.busy };
  }
}
