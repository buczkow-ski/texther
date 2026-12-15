// spec: FEATURES §4.2, PLAN Phase 5
import { mulberry32 } from '../util/prng';
import { err, ok, type Result } from '../util/result';
import type { AnimationCategory, AnimationRecipe, AnimTarget } from './recipe';

export interface RandomAnimationOptions {
  seed: number;
  categories?: readonly AnimationCategory[];
  target?: AnimTarget;
  kind?: 'in' | 'out' | 'loop';
  excludeIds?: readonly string[];
}

export function filterEligibleAnimations(
  catalog: readonly AnimationRecipe[],
  opts: Omit<RandomAnimationOptions, 'seed'>,
): AnimationRecipe[] {
  const catSet = opts.categories && opts.categories.length > 0 ? new Set(opts.categories) : null;
  const excludeSet = opts.excludeIds ? new Set(opts.excludeIds) : null;

  return catalog.filter((r) => {
    if (catSet && !catSet.has(r.category)) return false;
    if (excludeSet && excludeSet.has(r.id)) return false;
    if (opts.target && !r.targets.includes(opts.target)) return false;
    if (opts.kind) {
      if (opts.kind === 'loop' && r.kind !== 'loop') return false;
      if ((opts.kind === 'in' || opts.kind === 'out') && r.kind === 'loop') return false;
      if (opts.kind === 'in' && r.kind === 'out') return false;
      if (opts.kind === 'out' && r.kind === 'in') return false;
    }
    return true;
  });
}

/** Deterministically picks one animation recipe from the filtered catalog using mulberry32(seed). */
export function pickRandomAnimation(
  catalog: readonly AnimationRecipe[],
  opts: RandomAnimationOptions,
): Result<AnimationRecipe, string> {
  const pool = filterEligibleAnimations(catalog, opts);
  if (pool.length === 0) {
    return err('No animations match the selected random filters');
  }
  const rng = mulberry32(opts.seed);
  return ok(rng.pick(pool));
}

/**
 * Deterministically picks one animation recipe per clip using a seeded PRNG.
 * When `avoidAdjacentRepeat` is true (default) and pool.length > 1, avoids picking the same
 * recipe for two consecutive clips.
 */
export function pickRandomAnimationsForClips(
  catalog: readonly AnimationRecipe[],
  clipCount: number,
  opts: RandomAnimationOptions & { avoidAdjacentRepeat?: boolean },
): Result<AnimationRecipe[], string> {
  if (!Number.isInteger(clipCount) || clipCount < 0) {
    return err('clipCount must be a non-negative integer');
  }
  if (clipCount === 0) return ok([]);

  const pool = filterEligibleAnimations(catalog, opts);
  if (pool.length === 0) {
    return err('No animations match the selected random filters');
  }

  const rng = mulberry32(opts.seed);
  const avoidRepeat = opts.avoidAdjacentRepeat ?? true;
  const chosen: AnimationRecipe[] = [];

  for (let i = 0; i < clipCount; i++) {
    const prev = chosen[i - 1];
    if (avoidRepeat && prev && pool.length > 1) {
      const subPool = pool.filter((r) => r.id !== prev.id);
      chosen.push(rng.pick(subPool));
    } else {
      chosen.push(rng.pick(pool));
    }
  }

  return ok(chosen);
}
