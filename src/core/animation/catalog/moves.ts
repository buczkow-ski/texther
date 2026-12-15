// spec: FEATURES §4.4 (Moves — 24 recipes)
import type { AnimationRecipe, AnimTarget } from '../recipe';

const ALL_TARGETS: readonly AnimTarget[] = ['clip', 'text-mogrt', 'image', 'graphic'];

export const MOVE_RECIPES: readonly AnimationRecipe[] = [
  {
    id: 'move.fade-slide-up',
    name: 'Fade Slide Up',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, 0.08] }, ease: 'cubic-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'cubic-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.slide-up',
    name: 'Slide Up',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, 0.25] }, ease: 'expo-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'move.slide-down',
    name: 'Slide Down',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, -0.25] }, ease: 'expo-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'move.slide-left',
    name: 'Slide Left',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0.3, 0] }, ease: 'expo-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'move.slide-right',
    name: 'Slide Right',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [-0.3, 0] }, ease: 'expo-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'move.rise',
    name: 'Rise',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, 0.14] }, ease: 'quart-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'sine-out' },
          { t: 0.7, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.drop',
    name: 'Drop',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, -0.22] }, ease: 'back-out' },
          { t: 1, v: { rel: [0, 0] } },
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
    id: 'move.push-left',
    name: 'Push Left',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [1.0, 0] }, ease: 'quart-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'move.push-right',
    name: 'Push Right',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [-1.0, 0] }, ease: 'quart-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'move.pop',
    name: 'Pop',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 0.2 }, ease: 'back-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'quad-out' },
          { t: 0.35, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.zoom-in',
    name: 'Zoom In',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 0.5 }, ease: 'expo-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'cubic-out' },
          { t: 0.6, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.zoom-out',
    name: 'Zoom Out',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 1.6 }, ease: 'expo-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'cubic-out' },
          { t: 0.6, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.grow',
    name: 'Grow',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'cubic-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.shrink',
    name: 'Shrink',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 1.35 }, ease: 'cubic-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.spin-in',
    name: 'Spin In',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel', 'mul'],
    channels: [
      {
        channel: 'motion.rotation',
        keys: [
          { t: 0, v: { rel: -180 }, ease: 'expo-out' },
          { t: 1, v: { rel: 0 } },
        ],
      },
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 0.25 }, ease: 'expo-out' },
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
    id: 'move.swing-top',
    name: 'Swing Top',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.rotation',
        keys: [
          { t: 0, v: { rel: -22 }, ease: 'back-out' },
          { t: 0.65, v: { rel: 6 }, ease: 'sine-in-out' },
          { t: 1, v: { rel: 0 } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'quad-out' },
          { t: 0.4, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.flip-x',
    name: 'Flip X',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scaleWidth',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'cubic-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'linear' },
          { t: 0.25, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.flip-y',
    name: 'Flip Y',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'cubic-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'linear' },
          { t: 0.25, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.bounce-up',
    name: 'Bounce Up',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, 0.28] }, ease: 'cubic-out' },
          { t: 0.55, v: { rel: [0, -0.05] }, ease: 'sine-in-out' },
          { t: 0.8, v: { rel: [0, 0.02] }, ease: 'sine-in-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'move.bounce-down',
    name: 'Bounce Down',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, -0.28] }, ease: 'cubic-out' },
          { t: 0.55, v: { rel: [0, 0.05] }, ease: 'sine-in-out' },
          { t: 0.8, v: { rel: [0, -0.02] }, ease: 'sine-in-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'move.elastic-scale',
    name: 'Elastic Scale',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 0.1 }, ease: 'cubic-out' },
          { t: 0.5, v: { mul: 1.18 }, ease: 'sine-in-out' },
          { t: 0.75, v: { mul: 0.93 }, ease: 'sine-in-out' },
          { t: 0.9, v: { mul: 1.03 }, ease: 'sine-in-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'move.whip-left',
    name: 'Whip Left',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Geometry2'],
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'transform.position',
        keys: [
          { t: 0, v: { rel: [0.85, 0] }, ease: 'expo-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
      {
        channel: 'transform.shutter',
        keys: [
          { t: 0, v: { abs: 300 }, ease: 'linear' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'move.whip-right',
    name: 'Whip Right',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    requiresEffects: ['AE.ADBE Geometry2'],
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'transform.position',
        keys: [
          { t: 0, v: { rel: [-0.85, 0] }, ease: 'expo-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
      {
        channel: 'transform.shutter',
        keys: [
          { t: 0, v: { abs: 300 }, ease: 'linear' },
          { t: 1, v: { abs: 0 } },
        ],
      },
    ],
  },
  {
    id: 'move.diagonal-tl',
    name: 'Diagonal Top-Left',
    category: 'moves',
    kind: 'both',
    targets: ALL_TARGETS,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [-0.24, -0.24] }, ease: 'expo-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 0 }, ease: 'cubic-out' },
          { t: 0.6, v: { mul: 1 } },
        ],
      },
    ],
  },
] as const;
