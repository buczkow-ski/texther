// spec: ARCHITECTURE §3.4 (ComponentParam.setInterpolationTypeAtKey constants — calibrated in phase 18)
export type InterpType =
  | 'linear'
  | 'hold'
  | 'bezier'
  | 'time'
  | 'timeTransitionStart'
  | 'timeTransitionEnd';

export const INTERP_TYPE_CODES: Readonly<Record<InterpType, number>> = {
  linear: 0,
  hold: 4,
  bezier: 5,
  time: 6,
  timeTransitionStart: 7,
  timeTransitionEnd: 8,
};

const CODE_TO_INTERP = new Map<number, InterpType>(
  (Object.entries(INTERP_TYPE_CODES) as [InterpType, number][]).map(([k, v]) => [v, k]),
);

export function interpToCode(interp: InterpType): number {
  return INTERP_TYPE_CODES[interp];
}

export function codeToInterp(code: number): InterpType {
  return CODE_TO_INTERP.get(code) ?? 'linear';
}
