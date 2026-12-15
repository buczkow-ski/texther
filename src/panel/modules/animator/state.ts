// spec: FEATURES §15-§18 (Animator tab state: Ease Keyframes, Speed Ramping, Anchor Control, Motion to Transform)
import { type AnchorPreset9 } from '../../../core/anchor/compensate';
import { type AnimatorTab } from '../../../core/model/ids';
import { type RampPresetId } from '../../../core/ramp/presets';

export interface AnimatorState {
  subtab: AnimatorTab;
  curve: [number, number, number, number];
  density: '1f' | '2f' | 'adaptive';
  rampPreset: RampPresetId;
  rampIntensity: number;
  anchorPreset: AnchorPreset9;
  resetMotion: boolean;
  shutterAngle: number;
  busy: boolean;
}

export type AnimatorAction =
  | { type: 'setSubtab'; subtab: AnimatorTab }
  | { type: 'setCurve'; curve: [number, number, number, number] }
  | { type: 'setDensity'; density: '1f' | '2f' | 'adaptive' }
  | { type: 'setRampPreset'; preset: RampPresetId }
  | { type: 'setRampIntensity'; intensity: number }
  | { type: 'setAnchorPreset'; preset: AnchorPreset9 }
  | { type: 'setResetMotion'; value: boolean }
  | { type: 'setShutterAngle'; angle: number }
  | { type: 'setBusy'; busy: boolean };

export function createInitialAnimatorState(initialSubtab: AnimatorTab = 'ease'): AnimatorState {
  return {
    subtab: initialSubtab,
    curve: [0.33, 0, 0.67, 1],
    density: '1f',
    rampPreset: 'hit',
    rampIntensity: 1,
    anchorPreset: 'center',
    resetMotion: true,
    shutterAngle: 180,
    busy: false,
  };
}

export function reduceAnimatorState(state: AnimatorState, action: AnimatorAction): AnimatorState {
  switch (action.type) {
    case 'setSubtab':
      return { ...state, subtab: action.subtab };
    case 'setCurve':
      return { ...state, curve: action.curve };
    case 'setDensity':
      return { ...state, density: action.density };
    case 'setRampPreset':
      return { ...state, rampPreset: action.preset };
    case 'setRampIntensity':
      return { ...state, rampIntensity: Math.max(0.5, Math.min(2, action.intensity)) };
    case 'setAnchorPreset':
      return { ...state, anchorPreset: action.preset };
    case 'setResetMotion':
      return { ...state, resetMotion: action.value };
    case 'setShutterAngle':
      return { ...state, shutterAngle: Math.max(0, Math.min(360, action.angle)) };
    case 'setBusy':
      return { ...state, busy: action.busy };
  }
}
