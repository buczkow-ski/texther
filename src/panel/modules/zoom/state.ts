// spec: FEATURES §14 (Zoom & Infinity Zoom state)
import { clampZoomBox } from '../../../core/zoom/box-math';

export interface ZoomBoxNorm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ZoomState {
  mode: 'zoom' | 'infinity';
  box: ZoomBoxNorm;
  durationFrames: number;
  autoSfx: boolean;
  sfxCounts: { bundled: number; custom: number } | null;
  lastSfxName: string | null;
  direction: 'in' | 'out';
  frameDataUrl: string | null;
  frameWidth: number;
  frameHeight: number;
  busy: boolean;
}

export type ZoomAction =
  | { type: 'setMode'; mode: 'zoom' | 'infinity' }
  | { type: 'setBox'; box: ZoomBoxNorm }
  | { type: 'setDurationFrames'; frames: number }
  | { type: 'setAutoSfx'; enabled: boolean }
  | { type: 'setSfxCounts'; bundled: number; custom: number }
  | { type: 'sfxPlaced'; name: string }
  | { type: 'setDirection'; direction: 'in' | 'out' }
  | { type: 'setFrame'; dataUrl: string | null; width?: number; height?: number }
  | { type: 'setBusy'; busy: boolean };

export function createInitialZoomState(): ZoomState {
  return {
    mode: 'zoom',
    box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    durationFrames: 12,
    autoSfx: false,
    sfxCounts: null,
    lastSfxName: null,
    direction: 'in',
    frameDataUrl: null,
    frameWidth: 320,
    frameHeight: 180,
    busy: false,
  };
}

export function reduceZoomState(state: ZoomState, action: ZoomAction): ZoomState {
  switch (action.type) {
    case 'setMode':
      return { ...state, mode: action.mode };
    case 'setBox': {
      const clamped = clampZoomBox(action.box, { preserveProportionalAspect: false, keepInFrame: true });
      return { ...state, box: { x: clamped.x, y: clamped.y, w: clamped.w, h: clamped.h } };
    }
    case 'setDurationFrames':
      return { ...state, durationFrames: Math.max(2, Math.min(90, action.frames)) };
    case 'setAutoSfx':
      return { ...state, autoSfx: action.enabled, sfxCounts: null };
    case 'setSfxCounts':
      return { ...state, sfxCounts: { bundled: action.bundled, custom: action.custom } };
    case 'sfxPlaced':
      return { ...state, lastSfxName: action.name };
    case 'setDirection':
      return { ...state, direction: action.direction };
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
