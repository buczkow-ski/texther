// spec: FEATURES §4.3
import type { CurveRef } from './curves';

export type AnimTarget = 'clip' | 'text-mogrt' | 'image' | 'graphic';

export type AnimationCategory = 'moves' | 'effects' | 'loops' | 'letters' | 'outline-glow';

export type AnimationKind = 'in' | 'out' | 'loop' | 'both';

export type ChannelId =
  | 'motion.position'
  | 'motion.scale'
  | 'motion.scaleWidth'
  | 'motion.rotation'
  | 'motion.anchor'
  | 'opacity.opacity'
  | 'transform.position'
  | 'transform.scale'
  | 'transform.skew'
  | 'transform.rotation'
  | 'transform.opacity'
  | 'transform.shutter'
  | `effect:${string}:${string}`
  | `mogrt:${string}`;

export type RecipeValueKind = 'rel' | 'mul' | 'abs';

export type RecipeValue =
  | { rel: number | [number, number] }
  | { mul: number | [number, number] }
  | { abs: number | [number, number] };

export interface RecipeKey {
  /** Normalized position in [0, 1] of the animation window (or loop period). */
  t: number;
  v: RecipeValue;
  ease?: CurveRef;
}

export interface RecipeChannel {
  channel: ChannelId;
  keys: readonly RecipeKey[];
}

export interface AnimationRecipe {
  readonly id: string;
  readonly name: string;
  readonly category: AnimationCategory;
  readonly kind: AnimationKind;
  readonly targets: readonly AnimTarget[];
  readonly requiresEffects?: readonly string[];
  readonly requiresMogrtControls?: readonly string[];
  readonly channels: readonly RecipeChannel[];
  readonly loopPeriodFrames?: number;
  readonly pingPong?: boolean;
  readonly intensityScales: readonly RecipeValueKind[];
}
