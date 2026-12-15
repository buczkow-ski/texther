// spec: FEATURES §15.2, §15.3, PLAN Phase 5
import { describe, expect, it } from 'vitest';
import {
  evalCubicBezier,
  evalCubicBezierSpeed,
  formatCubicBezierCss,
  parseCubicBezierCss,
  sampleBezierCoord,
  solveBezierS,
} from '../../../src/core/animation/bezier';
import { CURVE_PRESETS, resolveCurve } from '../../../src/core/animation/curves';
import { mulberry32 } from '../../../src/core/util/prng';

describe('FEATURES §15.2–15.3 cubic-Bézier solver & curve presets', () => {
  it('solves |Bx(s) - u| < 1e-6 across 10,000 random cubic-Bézier curves', () => {
    const rng = mulberry32(1337);
    for (let i = 0; i < 10000; i++) {
      const x1 = rng.next();
      const x2 = rng.next();
      const u = rng.next();
      const s = solveBezierS(u, x1, x2);
      const bx = sampleBezierCoord(s, x1, x2);
      expect(Math.abs(bx - u)).toBeLessThan(1e-6);
    }
  });

  it('handles steep/degenerate curves (x1=0, x2=0 and x1=1, x2=1) and exact endpoints', () => {
    const steep = [0, 1.5, 0, 1] as const;
    expect(evalCubicBezier(0, steep)).toBe(0);
    expect(evalCubicBezier(1, steep)).toBe(1);
    const s = solveBezierS(0.5, 0, 0);
    expect(Math.abs(sampleBezierCoord(s, 0, 0) - 0.5)).toBeLessThan(1e-6);

    const flat = [1, 0, 1, 0] as const;
    const s2 = solveBezierS(0.5, 1, 1);
    expect(Math.abs(sampleBezierCoord(s2, 1, 1) - 0.5)).toBeLessThan(1e-6);
    expect(evalCubicBezier(0, flat)).toBe(0);
    expect(evalCubicBezier(1, flat)).toBe(1);
  });

  it('evaluates overshoot curves outside [0, 1] and computes positive speed for monotonic curves', () => {
    const backOut = resolveCurve('back-out');
    expect(backOut.ok).toBe(true);
    if (backOut.ok) {
      expect(evalCubicBezier(0.5, backOut.value)).toBeGreaterThan(1);
    }

    const easyEase = resolveCurve('easy-ease');
    expect(easyEase.ok).toBe(true);
    if (easyEase.ok) {
      expect(easyEase.value).toEqual([0.333, 0, 0.667, 1]);
      expect(evalCubicBezier(0.5, easyEase.value)).toBeCloseTo(0.5, 4);
      expect(evalCubicBezierSpeed(0.5, easyEase.value)).toBeGreaterThan(1);
    }
  });

  it('includes CSS, AE Easy Ease, Penner, and Back overshoot presets and parses CSS syntax', () => {
    const ids = new Set(CURVE_PRESETS.map((c) => c.id));
    expect(ids.size).toBe(CURVE_PRESETS.length);
    for (const required of [
      'linear',
      'ease',
      'ease-in',
      'ease-out',
      'ease-in-out',
      'easy-ease',
      'easy-ease-in',
      'easy-ease-out',
      'quad-in',
      'cubic-out',
      'expo-in-out',
      'circ-out',
      'back-out',
    ]) {
      expect(ids.has(required)).toBe(true);
    }

    const css = formatCubicBezierCss([0.333, 0, 0.667, 1]);
    expect(css).toBe('cubic-bezier(0.333, 0, 0.667, 1)');
    const parsed = parseCubicBezierCss(css);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toEqual([0.333, 0, 0.667, 1]);
    expect(parseCubicBezierCss('cubic-bezier(-0.2, 0, 1, 1)').ok).toBe(false);
  });
});
