// spec: FEATURES §15.3, PLAN Phase 5
import { describe, expect, it } from 'vitest';
import { bakeSegment, MAX_BAKE_KEYS_PER_PARAM } from '../../../src/core/animation/bake';
import { evalCubicBezier } from '../../../src/core/animation/bezier';
import { getCurvePreset } from '../../../src/core/animation/curves';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { framesToTicks } from '../../../src/core/time/ticks';

const FPS30 = STANDARD_FRAME_RATES['30']!;

describe('FEATURES §15.3 keyframe baking (1f, 2f, adaptive, 2000-key warning)', () => {
  it('bakes 1f and 2f densities monotonically with exact endpoints and linear interp', () => {
    const expoOut = getCurvePreset('expo-out')!.bezier;
    const t0 = framesToTicks(0, FPS30);
    const t1 = framesToTicks(20, FPS30);

    const res1f = bakeSegment({
      t0Ticks: t0,
      v0: 0,
      t1Ticks: t1,
      v1: 100,
      curve: expoOut,
      frameRate: FPS30,
      density: '1f',
    });

    expect(res1f.exceededLimit).toBe(false);
    expect(res1f.keys).toHaveLength(21); // frames 0..20 inclusive
    expect(res1f.keys[0]).toEqual({ ticks: t0, value: 0, interp: 'linear' });
    expect(res1f.keys[20]).toEqual({ ticks: t1, value: 100, interp: 'linear' });
    for (let i = 1; i < res1f.keys.length; i++) {
      expect(res1f.keys[i]!.ticks).toBeGreaterThan(res1f.keys[i - 1]!.ticks);
      expect(res1f.keys[i]!.interp).toBe('linear');
    }

    const res2f = bakeSegment({
      t0Ticks: t0,
      v0: [0.5, 0.7],
      t1Ticks: t1,
      v1: [0.5, 0.5],
      curve: expoOut,
      frameRate: FPS30,
      density: '2f',
    });
    expect(res2f.keys.length).toBeLessThan(res1f.keys.length);
    expect(res2f.keys[0]!.value).toEqual([0.5, 0.7]);
    expect(res2f.keys[res2f.keys.length - 1]!.value).toEqual([0.5, 0.5]);
  });

  it('adaptive mode stays within 0.5% tolerance across every intermediate frame using fewer keys', () => {
    const curve = getCurvePreset('cubic-in-out')!.bezier;
    const t0 = framesToTicks(0, FPS30);
    const t1 = framesToTicks(60, FPS30);
    const tolFrac = 0.005;
    const v0 = 0;
    const v1 = 200;

    const res = bakeSegment({
      t0Ticks: t0,
      v0,
      t1Ticks: t1,
      v1,
      curve,
      frameRate: FPS30,
      density: 'adaptive',
      adaptiveTolerance: tolFrac,
    });

    expect(res.keys.length).toBeLessThan(61);
    expect(res.keys[0]!.ticks).toBe(t0);
    expect(res.keys[res.keys.length - 1]!.ticks).toBe(t1);

    // Check every frame 0..60 against linear interpolation of the adaptive keys
    for (let f = 0; f <= 60; f++) {
      const ft = framesToTicks(f, FPS30);
      const u = f / 60;
      const exact = v0 + (v1 - v0) * evalCubicBezier(u, curve);

      // Find surrounding baked keys
      let left = res.keys[0]!;
      let right = res.keys[res.keys.length - 1]!;
      for (let i = 0; i < res.keys.length - 1; i++) {
        if (res.keys[i]!.ticks <= ft && ft <= res.keys[i + 1]!.ticks) {
          left = res.keys[i]!;
          right = res.keys[i + 1]!;
          break;
        }
      }
      const span = Number(right.ticks - left.ticks);
      const frac = span === 0 ? 0 : Number(ft - left.ticks) / span;
      const approx = (left.value as number) + ((right.value as number) - (left.value as number)) * frac;
      expect(Math.abs(exact - approx)).toBeLessThanOrEqual(tolFrac * (v1 - v0) + 1e-9);
    }
  });

  it('emits a warning when baked keyframes exceed 2,000 keys per parameter', () => {
    const curve = getCurvePreset('cubic-out')!.bezier;
    const res = bakeSegment({
      t0Ticks: framesToTicks(0, FPS30),
      v0: 0,
      t1Ticks: framesToTicks(2100, FPS30),
      v1: 100,
      curve,
      frameRate: FPS30,
      density: '1f',
    });
    expect(res.keys.length).toBeGreaterThan(MAX_BAKE_KEYS_PER_PARAM);
    expect(res.exceededLimit).toBe(true);
    expect(res.warnings.length).toBeGreaterThan(0);
  });
});
