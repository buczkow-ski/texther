// spec: ARCHITECTURE §3.2, PLAN Phase 1
import { describe, expect, it } from 'vitest';
import {
  frameRateFromTimebase,
  frameRateFromWire,
  frameRateToWire,
  STANDARD_FRAME_RATES,
} from '../../../src/core/time/framerate';
import {
  framesToTicks,
  parseTicks,
  secondsToTicks,
  snapTicksToFrame,
  TICKS_PER_SECOND,
  ticksToFrames,
  ticksToSeconds,
} from '../../../src/core/time/ticks';
import { parseTimecode, ticksToTimecode } from '../../../src/core/time/timecode';
import { mulberry32 } from '../../../src/core/util/prng';

describe('ARCHITECTURE §3.2 time / ticks / timecode', () => {
  it('round-trips ticks <-> seconds <-> timecode across all standard frame rates (10k property tests)', () => {
    const rng = mulberry32(42);
    const rates = Object.values(STANDARD_FRAME_RATES);
    for (let i = 0; i < 10000; i++) {
      const rate = rates[i % rates.length]!;
      const frame = rng.int(0, 60 * 60 * 12 * Math.round(rate.fps)); // up to 12 hours
      const ticks = framesToTicks(frame, rate);
      expect(ticksToFrames(ticks, rate)).toBe(frame);

      const sec = ticksToSeconds(ticks);
      const backTicks = secondsToTicks(sec, rate);
      expect(backTicks).toBe(ticks);

      const tc = ticksToTimecode(ticks, rate);
      const parsed = parseTimecode(tc, rate);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.value).toBe(ticks);
      }
    }
  });

  it('handles 29.97 drop-frame minute boundaries properly', () => {
    const df = STANDARD_FRAME_RATES['29.97-df']!;
    // Frame 1799 is 00:00:59;29, frame 1800 skips ;00 and ;01 -> 00:01:00;02
    expect(ticksToTimecode(framesToTicks(1799, df), df)).toBe('00:00:59;29');
    expect(ticksToTimecode(framesToTicks(1800, df), df)).toBe('00:01:00;02');
    // 10-minute boundary does NOT drop frames
    const framesAt10Min = 17982;
    expect(ticksToTimecode(framesToTicks(framesAt10Min, df), df)).toBe('00:10:00;00');
    // Invalid dropped frame rejected
    expect(parseTimecode('00:01:00;00', df).ok).toBe(false);
    expect(parseTimecode('00:01:00;01', df).ok).toBe(false);
  });

  it('preserves >10 hour timelines without float precision loss', () => {
    const rate = STANDARD_FRAME_RATES['25']!;
    const elevenHoursTicks = 11n * 3600n * TICKS_PER_SECOND;
    expect(parseTicks(elevenHoursTicks.toString())).toBe(elevenHoursTicks);
    expect(ticksToTimecode(elevenHoursTicks, rate)).toBe('11:00:00:00');
  });

  it('snaps floor/ceil/nearest and converts wire frame rates', () => {
    const rate = frameRateFromTimebase('10160640000', false);
    const wire = frameRateToWire(rate);
    expect(frameRateFromWire(wire).ticksPerFrame).toBe(10160640000n);
    const halfFrame = rate.ticksPerFrame / 2n;
    expect(snapTicksToFrame(halfFrame - 1n, rate, 'nearest')).toBe(0n);
    expect(snapTicksToFrame(halfFrame + 1n, rate, 'nearest')).toBe(rate.ticksPerFrame);
    expect(snapTicksToFrame(halfFrame + 1n, rate, 'floor')).toBe(0n);
    expect(snapTicksToFrame(1n, rate, 'ceil')).toBe(rate.ticksPerFrame);
  });
});
