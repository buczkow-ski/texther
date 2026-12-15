// spec: FEATURES §15.2
import { err, ok, type Result } from '../util/result';
import { isValidCubicBezier, type CubicBezier } from './bezier';

export type CurveCategory = 'css' | 'ae' | 'penner' | 'overshoot';

export interface CurvePreset {
  readonly id: string;
  readonly name: string;
  readonly category: CurveCategory;
  readonly bezier: CubicBezier;
}

export interface UserCurve {
  id: string;
  name: string;
  bezier: CubicBezier;
  createdAt: string;
}

/** Reference to a curve: either a preset/user curve ID or explicit cubic-bezier tuple. */
export type CurveRef = string | CubicBezier;

export const CURVE_PRESETS: readonly CurvePreset[] = [
  // CSS built-ins
  { id: 'linear', name: 'Linear', category: 'css', bezier: [0, 0, 1, 1] },
  { id: 'ease', name: 'Ease', category: 'css', bezier: [0.25, 0.1, 0.25, 1] },
  { id: 'ease-in', name: 'Ease In', category: 'css', bezier: [0.42, 0, 1, 1] },
  { id: 'ease-out', name: 'Ease Out', category: 'css', bezier: [0, 0, 0.58, 1] },
  { id: 'ease-in-out', name: 'Ease In Out', category: 'css', bezier: [0.42, 0, 0.58, 1] },

  // After Effects Easy Ease presets (FEATURES §15.2)
  { id: 'easy-ease', name: 'Easy Ease', category: 'ae', bezier: [0.333, 0, 0.667, 1] },
  { id: 'easy-ease-in', name: 'Easy Ease In', category: 'ae', bezier: [0.333, 0, 1, 1] },
  { id: 'easy-ease-out', name: 'Easy Ease Out', category: 'ae', bezier: [0, 0, 0.667, 1] },

  // Penner / easings.net cubic-Bézier approximations
  { id: 'quad-in', name: 'Quad In', category: 'penner', bezier: [0.11, 0, 0.5, 0] },
  { id: 'quad-out', name: 'Quad Out', category: 'penner', bezier: [0.5, 1, 0.89, 1] },
  { id: 'quad-in-out', name: 'Quad In Out', category: 'penner', bezier: [0.45, 0, 0.55, 1] },

  { id: 'cubic-in', name: 'Cubic In', category: 'penner', bezier: [0.32, 0, 0.67, 0] },
  { id: 'cubic-out', name: 'Cubic Out', category: 'penner', bezier: [0.33, 1, 0.68, 1] },
  { id: 'cubic-in-out', name: 'Cubic In Out', category: 'penner', bezier: [0.65, 0, 0.35, 1] },

  { id: 'quart-in', name: 'Quart In', category: 'penner', bezier: [0.5, 0, 0.75, 0] },
  { id: 'quart-out', name: 'Quart Out', category: 'penner', bezier: [0.25, 1, 0.5, 1] },
  { id: 'quart-in-out', name: 'Quart In Out', category: 'penner', bezier: [0.76, 0, 0.24, 1] },

  { id: 'quint-in', name: 'Quint In', category: 'penner', bezier: [0.64, 0, 0.78, 0] },
  { id: 'quint-out', name: 'Quint Out', category: 'penner', bezier: [0.22, 1, 0.36, 1] },
  { id: 'quint-in-out', name: 'Quint In Out', category: 'penner', bezier: [0.83, 0, 0.17, 1] },

  { id: 'sine-in', name: 'Sine In', category: 'penner', bezier: [0.12, 0, 0.39, 0] },
  { id: 'sine-out', name: 'Sine Out', category: 'penner', bezier: [0.61, 1, 0.88, 1] },
  { id: 'sine-in-out', name: 'Sine In Out', category: 'penner', bezier: [0.37, 0, 0.63, 1] },

  { id: 'expo-in', name: 'Expo In', category: 'penner', bezier: [0.7, 0, 0.84, 0] },
  { id: 'expo-out', name: 'Expo Out', category: 'penner', bezier: [0.16, 1, 0.3, 1] },
  { id: 'expo-in-out', name: 'Expo In Out', category: 'penner', bezier: [0.87, 0, 0.13, 1] },

  { id: 'circ-in', name: 'Circ In', category: 'penner', bezier: [0.55, 0, 1, 0.45] },
  { id: 'circ-out', name: 'Circ Out', category: 'penner', bezier: [0, 0.55, 0.45, 1] },
  { id: 'circ-in-out', name: 'Circ In Out', category: 'penner', bezier: [0.85, 0, 0.15, 1] },

  // Overshoot (Back)
  { id: 'back-in', name: 'Back In', category: 'overshoot', bezier: [0.36, 0, 0.66, -0.56] },
  { id: 'back-out', name: 'Back Out', category: 'overshoot', bezier: [0.34, 1.56, 0.64, 1] },
  { id: 'back-in-out', name: 'Back In Out', category: 'overshoot', bezier: [0.68, -0.6, 0.32, 1.6] },
] as const;

const PRESET_BY_ID = new Map<string, CurvePreset>(CURVE_PRESETS.map((c) => [c.id, c]));

export function getCurvePreset(id: string): CurvePreset | undefined {
  return PRESET_BY_ID.get(id);
}

export function resolveCurve(
  ref?: CurveRef,
  userCurves?: readonly UserCurve[],
): Result<CubicBezier, string> {
  if (ref === undefined) {
    return ok(PRESET_BY_ID.get('cubic-out')!.bezier);
  }
  if (typeof ref === 'string') {
    const preset = PRESET_BY_ID.get(ref);
    if (preset) return ok(preset.bezier);
    const custom = userCurves?.find((c) => c.id === ref);
    if (custom) {
      return isValidCubicBezier(custom.bezier)
        ? ok(custom.bezier)
        : err(`Invalid user curve "${ref}"`);
    }
    return err(`Unknown curve preset "${ref}"`);
  }
  if (!isValidCubicBezier(ref)) {
    return err('Invalid cubic-bezier control points');
  }
  return ok(ref);
}

export function isLinearCurve(b: CubicBezier): boolean {
  return Math.abs(b[0] - b[1]) < 1e-9 && Math.abs(b[2] - b[3]) < 1e-9;
}
