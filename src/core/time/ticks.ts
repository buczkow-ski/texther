// spec: ARCHITECTURE §3.2, PLAN Phase 1
import { TICKS_PER_SECOND, type FrameRate } from './framerate';

export { TICKS_PER_SECOND };

export function parseTicks(value: string | bigint): bigint {
  if (typeof value === 'bigint') return value;
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new RangeError(`Invalid tick string: "${value}"`);
  }
  return BigInt(trimmed);
}

export function formatTicks(ticks: bigint): string {
  return ticks.toString();
}

export function ticksToSeconds(ticks: bigint | string): number {
  const t = parseTicks(ticks);
  const whole = t / TICKS_PER_SECOND;
  const rem = t % TICKS_PER_SECOND;
  return Number(whole) + Number(rem) / Number(TICKS_PER_SECOND);
}

export function framesToTicks(frames: number, rate: FrameRate): bigint {
  return BigInt(Math.round(frames)) * rate.ticksPerFrame;
}

export function ticksToFrames(ticks: bigint | string, rate: FrameRate): number {
  const t = parseTicks(ticks);
  const sign = t < 0n ? -1n : 1n;
  const abs = t < 0n ? -t : t;
  const rounded = (abs + rate.ticksPerFrame / 2n) / rate.ticksPerFrame;
  return Number(sign * rounded);
}

export function snapTicksToFrame(
  ticks: bigint | string,
  rate: FrameRate,
  mode: 'nearest' | 'floor' | 'ceil' = 'nearest',
): bigint {
  const t = parseTicks(ticks);
  const tpf = rate.ticksPerFrame;
  if (mode === 'floor') {
    if (t >= 0n) return (t / tpf) * tpf;
    return -(((-t + tpf - 1n) / tpf) * tpf);
  }
  if (mode === 'ceil') {
    if (t >= 0n) return ((t + tpf - 1n) / tpf) * tpf;
    return -((-t / tpf) * tpf);
  }
  const sign = t < 0n ? -1n : 1n;
  const abs = t < 0n ? -t : t;
  return sign * (((abs + tpf / 2n) / tpf) * tpf);
}

export function secondsToTicks(
  seconds: number,
  rate?: FrameRate,
  snapMode: 'nearest' | 'floor' | 'ceil' = 'nearest',
): bigint {
  if (!Number.isFinite(seconds)) {
    throw new RangeError(`seconds must be finite, got ${seconds}`);
  }
  const sign = seconds < 0 ? -1n : 1n;
  const absSec = Math.abs(seconds);
  const wholeSec = Math.floor(absSec);
  const fracSec = absSec - wholeSec;
  const raw =
    sign * (BigInt(wholeSec) * TICKS_PER_SECOND + BigInt(Math.round(fracSec * Number(TICKS_PER_SECOND))));
  return rate ? snapTicksToFrame(raw, rate, snapMode) : raw;
}
