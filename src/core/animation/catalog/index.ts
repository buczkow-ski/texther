// spec: FEATURES §4.4 (90 built-in animation recipes: 24/20/16/16/14)
import type { AnimationCategory, AnimationRecipe, AnimTarget } from '../recipe';
import { EFFECT_RECIPES } from './effects';
import { LETTER_RECIPES } from './letters';
import { LOOP_RECIPES } from './loops';
import { MOVE_RECIPES } from './moves';
import { OUTLINE_GLOW_RECIPES } from './outline-glow';

export { EFFECT_RECIPES, LETTER_RECIPES, LOOP_RECIPES, MOVE_RECIPES, OUTLINE_GLOW_RECIPES };

export const ANIMATION_CATALOG: readonly AnimationRecipe[] = [
  ...MOVE_RECIPES,
  ...EFFECT_RECIPES,
  ...LOOP_RECIPES,
  ...LETTER_RECIPES,
  ...OUTLINE_GLOW_RECIPES,
];

const BY_ID = new Map<string, AnimationRecipe>(ANIMATION_CATALOG.map((r) => [r.id, r]));

export function getAnimationById(id: string): AnimationRecipe | undefined {
  return BY_ID.get(id);
}

export function getAnimationsByCategory(category: AnimationCategory): readonly AnimationRecipe[] {
  return ANIMATION_CATALOG.filter((r) => r.category === category);
}

export function getAnimationsForTarget(target: AnimTarget): readonly AnimationRecipe[] {
  return ANIMATION_CATALOG.filter((r) => r.targets.includes(target));
}
