// spec: FEATURES §4.4 (Outline & Glow — 14 recipes)
import type { AnimationRecipe, AnimTarget } from '../recipe';

const ALL_TARGETS: readonly AnimTarget[] = ['clip', 'text-mogrt', 'image', 'graphic'];
const MOGRT_ONLY: readonly AnimTarget[] = ['text-mogrt'];

export const OUTLINE_GLOW_RECIPES: readonly AnimationRecipe[] = [
  {
    id: 'outline-glow.outline-draw',
    name: 'Outline Draw',
    category: 'outline-glow',
    kind: 'both',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Outline Trim'],
    intensityScales: [],
    channels: [
      {
        channel: 'mogrt:TX Outline Trim',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 100 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.outline-pulse',
    name: 'Outline Pulse',
    category: 'outline-glow',
    kind: 'loop',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Outline Width'],
    loopPeriodFrames: 30,
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'mogrt:TX Outline Width',
        keys: [
          { t: 0, v: { abs: 4 }, ease: 'sine-in-out' },
          { t: 0.5, v: { abs: 10 }, ease: 'sine-in-out' },
          { t: 1, v: { abs: 4 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.outline-fade',
    name: 'Outline Fade',
    category: 'outline-glow',
    kind: 'both',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Outline Opacity'],
    intensityScales: [],
    channels: [
      {
        channel: 'mogrt:TX Outline Opacity',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'sine-in-out' },
          { t: 1, v: { abs: 100 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.stroke-grow',
    name: 'Stroke Grow',
    category: 'outline-glow',
    kind: 'both',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Outline Width'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'mogrt:TX Outline Width',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 8 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.glow-in',
    name: 'Glow In',
    category: 'outline-glow',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Alpha Glow'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Alpha Glow:Glow',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 65 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.glow-out',
    name: 'Glow Out',
    category: 'outline-glow',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Alpha Glow'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Alpha Glow:Glow',
        keys: [
          { t: 0, v: { abs: 75 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.neon-flicker',
    name: 'Neon Flicker',
    category: 'outline-glow',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Alpha Glow'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Alpha Glow:Glow',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'linear' },
          { t: 0.2, v: { abs: 90 }, ease: 'linear' },
          { t: 0.35, v: { abs: 15 }, ease: 'linear' },
          { t: 0.55, v: { abs: 95 }, ease: 'linear' },
          { t: 0.75, v: { abs: 30 }, ease: 'linear' },
          { t: 1, v: { abs: 80 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.shadow-drop',
    name: 'Shadow Drop',
    category: 'outline-glow',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Drop Shadow'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Drop Shadow:Distance',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 18 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Drop Shadow:Softness',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 20 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.shadow-lift',
    name: 'Shadow Lift',
    category: 'outline-glow',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Drop Shadow'],
    intensityScales: ['abs', 'mul'],
    channels: [
      {
        channel: 'effect:AE.ADBE Drop Shadow:Distance',
        keys: [
          { t: 0, v: { abs: 2 }, ease: 'expo-out' },
          { t: 1, v: { abs: 26 } },
        ],
      },
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 0.96 }, ease: 'expo-out' },
          { t: 1, v: { mul: 1.04 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.long-shadow',
    name: 'Long Shadow',
    category: 'outline-glow',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Drop Shadow'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Drop Shadow:Distance',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'quart-out' },
          { t: 1, v: { abs: 48 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Drop Shadow:Opacity',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'quad-out' },
          { t: 1, v: { abs: 65 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.halo',
    name: 'Halo',
    category: 'outline-glow',
    kind: 'both',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Glow Radius', 'TX Glow Intensity'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'mogrt:TX Glow Radius',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 32 } },
        ],
      },
      {
        channel: 'mogrt:TX Glow Intensity',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 70 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.edge-light',
    name: 'Edge Light',
    category: 'outline-glow',
    kind: 'both',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Edge Light'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'mogrt:TX Edge Light',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'sine-in-out' },
          { t: 1, v: { abs: 100 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.soft-glow-loop',
    name: 'Soft Glow Loop',
    category: 'outline-glow',
    kind: 'loop',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Alpha Glow'],
    loopPeriodFrames: 48,
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Alpha Glow:Glow',
        keys: [
          { t: 0, v: { abs: 15 }, ease: 'sine-in-out' },
          { t: 0.5, v: { abs: 55 }, ease: 'sine-in-out' },
          { t: 1, v: { abs: 15 } },
        ],
      },
    ],
  },
  {
    id: 'outline-glow.underline-draw',
    name: 'Underline Draw',
    category: 'outline-glow',
    kind: 'both',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Underline Progress'],
    intensityScales: [],
    channels: [
      {
        channel: 'mogrt:TX Underline Progress',
        keys: [
          { t: 0, v: { abs: 0 }, ease: 'expo-out' },
          { t: 1, v: { abs: 100 } },
        ],
      },
    ],
  },
] as const;
