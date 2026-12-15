// spec: FEATURES §4.5 (CSS live preview transform helper for animation recipes)
import { type AnimationRecipe } from '../../../core/animation/recipe';

export function buildPreviewCssTransform(recipe: AnimationRecipe, progress: number): {
  transform: string;
  opacity: number;
} {
  const t = Math.max(0, Math.min(1, progress));
  let tx = 0;
  let ty = 0;
  let scale = 1;
  let rot = 0;
  let opacity = 1;

  for (const ch of recipe.channels) {
    if (ch.keys.length === 0) continue;
    const first = ch.keys[0]!;
    const last = ch.keys[ch.keys.length - 1]!;
    const lerpNum = (a: number, b: number): number => a + (b - a) * t;
    if (ch.channel === 'motion.scale' && typeof first.v === 'number' && typeof last.v === 'number') {
      scale = lerpNum(first.v, last.v) / 100;
    } else if (ch.channel === 'motion.rotation' && typeof first.v === 'number' && typeof last.v === 'number') {
      rot = lerpNum(first.v, last.v);
    } else if (ch.channel === 'opacity.opacity' && typeof first.v === 'number' && typeof last.v === 'number') {
      opacity = lerpNum(first.v, last.v) / 100;
    } else if (ch.channel === 'motion.position' && Array.isArray(first.v) && Array.isArray(last.v)) {
      tx = lerpNum((first.v[0] ?? 0.5) - 0.5, (last.v[0] ?? 0.5) - 0.5) * 60;
      ty = lerpNum((first.v[1] ?? 0.5) - 0.5, (last.v[1] ?? 0.5) - 0.5) * 60;
    }
  }

  return {
    transform: `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${scale.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`,
    opacity: Math.max(0, Math.min(1, opacity)),
  };
}
