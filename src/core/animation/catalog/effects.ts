// spec: FEATURES §4.4 (Effects — 20 recipes)
import type { AnimationRecipe, AnimTarget } from '../recipe';

const ALL_TARGETS: readonly AnimTarget[] = ['clip', 'text-mogrt', 'image', 'graphic'];

export const EFFECT_RECIPES: readonly AnimationRecipe[] = [
  {
    id: 'effects.fade',
    name: 'Fade',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: [],
    channels: [
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'sine-in-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'effects.blur-in',
    name: 'Blur In',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Gaussian Blur 2'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Gaussian Blur 2:Blurriness',
        keys: [
          { t: 0, v: { abs: 60 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'quad-out' },
          { t: 0.6, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'effects.focus-pull',
    name: 'Focus Pull',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Gaussian Blur 2'],
    intensityScales: ['abs', 'mul'],
    channels: [
      {
        channel: 'effect:AE.ADBE Gaussian Blur 2:Blurriness',
        keys: [
          { t: 0, v: { abs: 45 }, ease: 'expo-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 1.08 }, ease: 'expo-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'effects.glitch-jitter',
    name: 'Glitch Jitter',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0.05, -0.02] }, ease: 'linear' },
          { t: 0.25, v: { rel: [-0.04, 0.02] }, ease: 'linear' },
          { t: 0.5, v: { rel: [0.03, 0.01] }, ease: 'linear' },
          { t: 0.75, v: { rel: [-0.015, -0.01] }, ease: 'linear' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'linear' },
          { t: 0.2, v: { mul: 1 }, ease: 'linear' },
          { t: 0.4, v: { mul: 0.3 }, ease: 'linear' },
          { t: 0.6, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'effects.flash',
    name: 'Flash',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Brightness & Contrast 2'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Brightness & Contrast 2:Brightness',
        keys: [
          { t: 0, v: { abs: 120 }, ease: 'expo-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.wipe-left',
    name: 'Wipe Left',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Linear Wipe'],
    intensityScales: [],
    channels: [
      {
        channel: 'effect:AE.ADBE Linear Wipe:Wipe Angle',
        keys: [
          { t: 0, v: { abs: 90 } },
          { t: 1, v: { abs: 90 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Linear Wipe:Transition Completion',
        keys: [
          { t: 0, v: { abs: 100 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.wipe-right',
    name: 'Wipe Right',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Linear Wipe'],
    intensityScales: [],
    channels: [
      {
        channel: 'effect:AE.ADBE Linear Wipe:Wipe Angle',
        keys: [
          { t: 0, v: { abs: 270 } },
          { t: 1, v: { abs: 270 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Linear Wipe:Transition Completion',
        keys: [
          { t: 0, v: { abs: 100 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.wipe-up',
    name: 'Wipe Up',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Linear Wipe'],
    intensityScales: [],
    channels: [
      {
        channel: 'effect:AE.ADBE Linear Wipe:Wipe Angle',
        keys: [
          { t: 0, v: { abs: 0 } },
          { t: 1, v: { abs: 0 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Linear Wipe:Transition Completion',
        keys: [
          { t: 0, v: { abs: 100 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.wipe-down',
    name: 'Wipe Down',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Linear Wipe'],
    intensityScales: [],
    channels: [
      {
        channel: 'effect:AE.ADBE Linear Wipe:Wipe Angle',
        keys: [
          { t: 0, v: { abs: 180 } },
          { t: 1, v: { abs: 180 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Linear Wipe:Transition Completion',
        keys: [
          { t: 0, v: { abs: 100 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.clip-reveal',
    name: 'Clip Reveal',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Crop'],
    intensityScales: [],
    channels: [
      {
        channel: 'effect:AE.ADBE Crop:Top',
        keys: [
          { t: 0, v: { abs: 50 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Crop:Bottom',
        keys: [
          { t: 0, v: { abs: 50 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.split-reveal-h',
    name: 'Split Reveal Horizontal',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Crop'],
    intensityScales: [],
    channels: [
      {
        channel: 'effect:AE.ADBE Crop:Left',
        keys: [
          { t: 0, v: { abs: 50 }, ease: 'expo-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Crop:Right',
        keys: [
          { t: 0, v: { abs: 50 }, ease: 'expo-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.split-reveal-v',
    name: 'Split Reveal Vertical',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Crop'],
    intensityScales: [],
    channels: [
      {
        channel: 'effect:AE.ADBE Crop:Top',
        keys: [
          { t: 0, v: { abs: 50 }, ease: 'expo-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Crop:Bottom',
        keys: [
          { t: 0, v: { abs: 50 }, ease: 'expo-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.desaturate-in',
    name: 'Desaturate In',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Tint'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Tint:Amount to Tint',
        keys: [
          { t: 0, v: { abs: 100 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.pixelate',
    name: 'Pixelate',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Mosaic'],
    intensityScales: [],
    channels: [
      {
        channel: 'effect:AE.ADBE Mosaic:Horizontal Blocks',
        keys: [
          { t: 0, v: { abs: 12 }, ease: 'expo-out' },
          { t: 1, v: { abs: 200 } },
        ],
      },
      {
        channel: 'effect:AE.ADBE Mosaic:Vertical Blocks',
        keys: [
          { t: 0, v: { abs: 12 }, ease: 'expo-out' },
          { t: 1, v: { abs: 200 } },
        ],
      },
    ],
  },
  {
    id: 'effects.ripple',
    name: 'Ripple',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Wave Warp'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Wave Warp:Wave Height',
        keys: [
          { t: 0, v: { abs: 28 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.shake-in',
    name: 'Shake In',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [-0.035, 0] }, ease: 'sine-in-out' },
          { t: 0.2, v: { rel: [0.03, 0] }, ease: 'sine-in-out' },
          { t: 0.4, v: { rel: [-0.02, 0] }, ease: 'sine-in-out' },
          { t: 0.65, v: { rel: [0.012, 0] }, ease: 'sine-in-out' },
          { t: 0.85, v: { rel: [-0.005, 0] }, ease: 'sine-in-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'effects.ghost-flicker',
    name: 'Ghost Flicker',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: [],
    channels: [
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'linear' },
          { t: 0.15, v: { mul: 0.85 }, ease: 'linear' },
          { t: 0.3, v: { mul: 0.15 }, ease: 'linear' },
          { t: 0.5, v: { mul: 0.95 }, ease: 'linear' },
          { t: 0.7, v: { mul: 0.35 }, ease: 'linear' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'effects.stretch-x',
    name: 'Stretch X',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scaleWidth',
        keys: [
          { t: 0, v: { mul: 1.65 }, ease: 'expo-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'quad-out' },
          { t: 0.5, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'effects.exposure-flash',
    name: 'Exposure Flash',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Lumetri'],
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'effect:AE.ADBE Lumetri:Exposure',
        keys: [
          { t: 0, v: { abs: 3.5 }, ease: 'expo-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'effects.crop-slide',
    name: 'Crop Slide',
    category: 'effects',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Crop'],
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'effect:AE.ADBE Crop:Right',
        keys: [
          { t: 0, v: { abs: 100 }, ease: 'cubic-out' },
          { t: 1, v: { abs: 0 } },
        ],
      },
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [-0.08, 0] }, ease: 'cubic-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
] as const;
