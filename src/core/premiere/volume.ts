// spec: PLAN §6 Risk R8, FEATURES §9 (Auto Censor volume dip)
// Premiere's Volume.Level parameter maps linear amplitude into a normalized 0..1 curve
// where 0 dB sits at ~0.1778279410038923 (10^(-15/20), max +15 dB = 1.0, -inf = 0.0).
// Centralised here so Phase 18 real-Premiere probe calibration adjusts one file.

export const PREMIERE_VOLUME_MAX_DB = 15.0;
export const PREMIERE_VOLUME_MIN_DB = -96.0;

export function dbToLinearGain(db: number): number {
  if (!Number.isFinite(db) || db <= PREMIERE_VOLUME_MIN_DB) return 0;
  return Math.pow(10, db / 20);
}

export function linearGainToDb(gain: number): number {
  if (!Number.isFinite(gain) || gain <= 0) return -Infinity;
  return 20 * Math.log10(gain);
}

/** Converts dB relative to unity (0 dB) into Premiere's normalized Volume.Level [0, 1]. */
export function dbToPremiereParam(db: number): number {
  if (!Number.isFinite(db) || db <= PREMIERE_VOLUME_MIN_DB) return 0;
  const clamped = Math.min(PREMIERE_VOLUME_MAX_DB, db);
  return Math.pow(10, (clamped - PREMIERE_VOLUME_MAX_DB) / 20);
}

/** Converts Premiere's normalized Volume.Level [0, 1] back to dB relative to unity. */
export function premiereParamToDb(param: number): number {
  if (!Number.isFinite(param) || param <= 0) return -Infinity;
  const clamped = Math.min(1, param);
  return 20 * Math.log10(clamped) + PREMIERE_VOLUME_MAX_DB;
}
