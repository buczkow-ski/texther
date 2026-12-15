// spec: FEATURES §15.2, §15.3
import { err, ok, type Result } from '../util/result';

/** Cubic Bézier control points [x1, y1, x2, y2], with x1, x2 in [0, 1]. */
export type CubicBezier = readonly [number, number, number, number];

export function isValidCubicBezier(b: unknown): b is CubicBezier {
  if (!Array.isArray(b) || b.length !== 4) return false;
  const [x1, y1, x2, y2] = b;
  return (
    typeof x1 === 'number' &&
    typeof y1 === 'number' &&
    typeof x2 === 'number' &&
    typeof y2 === 'number' &&
    Number.isFinite(x1) &&
    Number.isFinite(y1) &&
    Number.isFinite(x2) &&
    Number.isFinite(y2) &&
    x1 >= 0 &&
    x1 <= 1 &&
    x2 >= 0 &&
    x2 <= 1
  );
}

/** Evaluates B(s) = 3(1-s)^2*s*p1 + 3(1-s)*s^2*p2 + s^3 using Horner's form. */
export function sampleBezierCoord(s: number, p1: number, p2: number): number {
  const a = 1 - 3 * p2 + 3 * p1;
  const b = 3 * p2 - 6 * p1;
  const c = 3 * p1;
  return ((a * s + b) * s + c) * s;
}

/** Evaluates derivative dB/ds = 3*a*s^2 + 2*b*s + c. */
export function sampleBezierDerivative(s: number, p1: number, p2: number): number {
  const a = 1 - 3 * p2 + 3 * p1;
  const b = 3 * p2 - 6 * p1;
  const c = 3 * p1;
  return (3 * a * s + 2 * b) * s + c;
}

/**
 * Solves Bx(s) = u for s in [0, 1] using 8 Newton-Raphson iterations
 * with a guaranteed bisection fallback to achieve |Bx(s) - u| < 1e-6 (FEATURES §15.3).
 */
export function solveBezierS(u: number, x1: number, x2: number, epsilon = 1e-7): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (x1 === x2 && x1 === 0 && u === 0) return 0;

  // Newton-Raphson (8 iterations)
  let s = u;
  for (let i = 0; i < 8; i++) {
    const errX = sampleBezierCoord(s, x1, x2) - u;
    if (Math.abs(errX) <= epsilon) {
      return s;
    }
    const dx = sampleBezierDerivative(s, x1, x2);
    if (Math.abs(dx) < 1e-9) break;
    const next = s - errX / dx;
    if (next < 0 || next > 1) break;
    s = next;
  }

  if (Math.abs(sampleBezierCoord(s, x1, x2) - u) <= epsilon) {
    return s;
  }

  // Bisection fallback (guaranteed monotonic on [0, 1] when x1, x2 in [0, 1])
  let lo = 0;
  let hi = 1;
  let mid = 0.5;
  for (let i = 0; i < 40; i++) {
    mid = 0.5 * (lo + hi);
    const val = sampleBezierCoord(mid, x1, x2);
    const diff = val - u;
    if (Math.abs(diff) <= epsilon) {
      return mid;
    }
    if (diff < 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return mid;
}

/** Evaluates y(u) for cubic-bezier(x1, y1, x2, y2). Exact at endpoints u <= 0 -> 0, u >= 1 -> 1. */
export function evalCubicBezier(u: number, bezier: CubicBezier): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const [x1, y1, x2, y2] = bezier;
  if (x1 === y1 && x2 === y2) return u; // exact linear shortcut
  const s = solveBezierS(u, x1, x2);
  return sampleBezierCoord(s, y1, y2);
}

/** Evaluates speed dy/du at normalized time u in [0, 1]. */
export function evalCubicBezierSpeed(u: number, bezier: CubicBezier): number {
  const [x1, y1, x2, y2] = bezier;
  const clampedU = Math.max(0, Math.min(1, u));
  const s = solveBezierS(clampedU, x1, x2);
  const dx = sampleBezierDerivative(s, x1, x2);
  const dy = sampleBezierDerivative(s, y1, y2);
  if (Math.abs(dx) < 1e-9) {
    return dy === 0 ? 0 : Math.sign(dy) * 1e6;
  }
  return dy / dx;
}

export function formatCubicBezierCss(bezier: CubicBezier): string {
  const fmt = (n: number): string => Number(n.toFixed(3)).toString();
  return `cubic-bezier(${fmt(bezier[0])}, ${fmt(bezier[1])}, ${fmt(bezier[2])}, ${fmt(bezier[3])})`;
}

export function parseCubicBezierCss(input: string): Result<CubicBezier, string> {
  const m =
    /^\s*(?:cubic-bezier\s*\(\s*)?([-+]?\d*\.?\d+)\s*,\s*([-+]?\d*\.?\d+)\s*,\s*([-+]?\d*\.?\d+)\s*,\s*([-+]?\d*\.?\d+)\s*\)?\s*$/i.exec(
      input,
    );
  if (!m) {
    return err(`Invalid cubic-bezier string: "${input}"`);
  }
  const vals = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as const;
  if (!isValidCubicBezier(vals)) {
    return err('cubic-bezier x1 and x2 must be in [0, 1] and all coordinates must be finite');
  }
  return ok(vals);
}
