// spec: ARCHITECTURE §3.2, LOCALIZATION §2 (timecodes never localized)
import { err, ok, type Result } from '../util/result';
import { type FrameRate } from './framerate';
import { framesToTicks, parseTicks, ticksToFrames } from './ticks';

function nominalFps(rate: FrameRate): number {
  return Math.round(rate.fps);
}

function dropCountPerMinute(rate: FrameRate): number {
  const nom = nominalFps(rate);
  if (!rate.dropFrame) return 0;
  if (nom === 30) return 2;
  if (nom === 60) return 4;
  return 0;
}

/**
 * Converts a frame index into SMPTE HH:MM:SS:FF (or HH:MM:SS;FF for drop-frame 29.97/59.94).
 */
export function framesToTimecode(totalFrames: number, rate: FrameRate): string {
  const sign = totalFrames < 0 ? '-' : '';
  const absFrames = Math.abs(Math.round(totalFrames));
  const nom = nominalFps(rate);
  const drop = dropCountPerMinute(rate);
  const sep = drop > 0 ? ';' : ':';

  let displayFrames = absFrames;
  if (drop > 0) {
    const framesPer10Min = nom * 600 - drop * 9;
    const framesPerMin = nom * 60 - drop;
    const d = Math.floor(absFrames / framesPer10Min);
    const m = absFrames % framesPer10Min;
    let added = drop * 9 * d;
    if (m >= nom * 60) {
      added += drop * (1 + Math.floor((m - nom * 60) / framesPerMin));
    }
    displayFrames = absFrames + added;
  }

  const ff = displayFrames % nom;
  const totalSec = Math.floor(displayFrames / nom);
  const ss = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const mm = totalMin % 60;
  const hh = Math.floor(totalMin / 60);

  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${sign}${pad(hh)}:${pad(mm)}:${pad(ss)}${sep}${pad(ff)}`;
}

export function ticksToTimecode(ticks: bigint | string, rate: FrameRate): string {
  const t = parseTicks(ticks);
  return framesToTimecode(ticksToFrames(t, rate), rate);
}

export function parseTimecode(tc: string, rate: FrameRate): Result<bigint, string> {
  const trimmed = tc.trim();
  const m = trimmed.match(/^(-)?(\d{1,3}):(\d{2}):(\d{2})([:;])(\d{2})$/);
  if (!m) {
    return err(`Invalid timecode format: "${tc}"`);
  }
  const neg = m[1] === '-';
  const hh = Number(m[2]);
  const mm = Number(m[3]);
  const ss = Number(m[4]);
  const sep = m[5];
  const ff = Number(m[6]);
  const nom = nominalFps(rate);
  const drop = dropCountPerMinute(rate);

  if (mm >= 60 || ss >= 60 || ff >= nom) {
    return err(`Timecode component out of range: "${tc}"`);
  }
  const isDf = drop > 0 || sep === ';';
  if (isDf && drop > 0 && ss === 0 && mm % 10 !== 0 && ff < drop) {
    return err(`Invalid drop-frame timecode (dropped frame number): "${tc}"`);
  }

  const totalMin = hh * 60 + mm;
  let frames = (totalMin * 60 + ss) * nom + ff;
  if (isDf && drop > 0) {
    const dropped = drop * (totalMin - Math.floor(totalMin / 10));
    frames -= dropped;
  }

  const signedFrames = neg ? -frames : frames;
  return ok(framesToTicks(signedFrames, rate));
}
