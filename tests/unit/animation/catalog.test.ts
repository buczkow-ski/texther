// spec: FEATURES §4.4, PLAN Phase 5
import { describe, expect, it } from 'vitest';
import {
  ANIMATION_CATALOG,
  EFFECT_RECIPES,
  getAnimationById,
  getAnimationsByCategory,
  getAnimationsForTarget,
  LETTER_RECIPES,
  LOOP_RECIPES,
  MOVE_RECIPES,
  OUTLINE_GLOW_RECIPES,
} from '../../../src/core/animation/catalog/index';
import { compileRecipe } from '../../../src/core/animation/compile';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { framesToTicks } from '../../../src/core/time/ticks';

const FPS30 = STANDARD_FRAME_RATES['30']!;

describe('FEATURES §4.4 Animation catalogue (exact 90 recipes: 24/20/16/16/14)', () => {
  it('has exact category counts (24/20/16/16/14 = 90) and 100% unique IDs', () => {
    expect(MOVE_RECIPES).toHaveLength(24);
    expect(EFFECT_RECIPES).toHaveLength(20);
    expect(LOOP_RECIPES).toHaveLength(16);
    expect(LETTER_RECIPES).toHaveLength(16);
    expect(OUTLINE_GLOW_RECIPES).toHaveLength(14);
    expect(ANIMATION_CATALOG).toHaveLength(90);

    const ids = new Set(ANIMATION_CATALOG.map((r) => r.id));
    expect(ids.size).toBe(90);

    expect(getAnimationsByCategory('moves')).toHaveLength(24);
    expect(getAnimationsByCategory('effects')).toHaveLength(20);
    expect(getAnimationsByCategory('loops')).toHaveLength(16);
    expect(getAnimationsByCategory('letters')).toHaveLength(16);
    expect(getAnimationsByCategory('outline-glow')).toHaveLength(14);

    // Letters recipes target only text-mogrt
    for (const r of LETTER_RECIPES) {
      expect(r.targets).toEqual(['text-mogrt']);
      expect(r.requiresMogrtControls).toContain('TX Letter Progress');
    }
    expect(getAnimationsForTarget('clip').every((r) => r.category !== 'letters')).toBe(true);
    expect(getAnimationById('move.pop')?.name).toBe('Pop');
  });

  it('compiles every single one of the 90 recipes cleanly for a reference clip', () => {
    const clip = {
      startTicks: framesToTicks(0, FPS30),
      endTicks: framesToTicks(90, FPS30), // 3 seconds @ 30fps
    };

    for (const recipe of ANIMATION_CATALOG) {
      if (recipe.kind === 'loop') {
        const ops = compileRecipe(recipe, {
          direction: 'loop',
          frames: 12,
          intensity: 1,
          clip,
          frameRate: FPS30,
        });
        expect(ops.length, `${recipe.id} loop ops`).toBeGreaterThan(0);
        for (const op of ops) {
          if (op.op === 'setKeys') {
            expect(op.keys.length).toBeGreaterThanOrEqual(2);
            const firstTick = BigInt(op.keys[0]!.ticks);
            const lastTick = BigInt(op.keys[op.keys.length - 1]!.ticks);
            expect(firstTick).toBeGreaterThanOrEqual(clip.startTicks);
            expect(lastTick).toBeLessThanOrEqual(clip.endTicks);
          }
        }
      } else {
        for (const direction of ['in', 'out'] as const) {
          const ops = compileRecipe(recipe, {
            direction,
            frames: 12,
            intensity: 1,
            clip,
            frameRate: FPS30,
          });
          expect(ops.length, `${recipe.id} ${direction} ops`).toBeGreaterThan(0);
          for (const op of ops) {
            if (op.op === 'setKeys') {
              expect(op.keys.length).toBeGreaterThanOrEqual(2);
              for (let i = 1; i < op.keys.length; i++) {
                expect(BigInt(op.keys[i]!.ticks)).toBeGreaterThan(BigInt(op.keys[i - 1]!.ticks));
              }
            }
          }
        }
      }
    }
  });
});
