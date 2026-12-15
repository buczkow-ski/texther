// spec: FEATURES §4.4 (Loops — 16 recipes)
import type { AnimationRecipe, AnimTarget } from '../recipe';

const ALL_TARGETS: readonly AnimTarget[] = ['clip', 'text-mogrt', 'image', 'graphic'];
const MOGRT_ONLY: readonly AnimTarget[] = ['text-mogrt'];

export const LOOP_RECIPES: readonly AnimationRecipe[] = [
  {
    id: 'loops.pulse',
    name: 'Pulse',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 24,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 1 }, ease: 'sine-in-out' },
          { t: 0.5, v: { mul: 1.08 }, ease: 'sine-in-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'loops.breathe',
    name: 'Breathe',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 60,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 1 }, ease: 'sine-in-out' },
          { t: 0.5, v: { mul: 1.04 }, ease: 'sine-in-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'loops.float',
    name: 'Float',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 48,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, 0] }, ease: 'sine-in-out' },
          { t: 0.5, v: { rel: [0, -0.025] }, ease: 'sine-in-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'loops.wiggle',
    name: 'Wiggle',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 24,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, 0] }, ease: 'sine-in-out' },
          { t: 0.2, v: { rel: [0.012, -0.008] }, ease: 'sine-in-out' },
          { t: 0.45, v: { rel: [-0.01, 0.011] }, ease: 'sine-in-out' },
          { t: 0.7, v: { rel: [0.009, 0.007] }, ease: 'sine-in-out' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
      {
        channel: 'motion.rotation',
        keys: [
          { t: 0, v: { rel: 0 }, ease: 'sine-in-out' },
          { t: 0.3, v: { rel: 1.8 }, ease: 'sine-in-out' },
          { t: 0.65, v: { rel: -1.5 }, ease: 'sine-in-out' },
          { t: 1, v: { rel: 0 } },
        ],
      },
    ],
  },
  {
    id: 'loops.shake-loop',
    name: 'Shake Loop',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 8,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [-0.012, 0.006] }, ease: 'linear' },
          { t: 0.25, v: { rel: [0.012, -0.006] }, ease: 'linear' },
          { t: 0.5, v: { rel: [-0.01, -0.008] }, ease: 'linear' },
          { t: 0.75, v: { rel: [0.01, 0.008] }, ease: 'linear' },
          { t: 1, v: { rel: [-0.012, 0.006] } },
        ],
      },
    ],
  },
  {
    id: 'loops.spin-loop',
    name: 'Spin Loop',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 60,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.rotation',
        keys: [
          { t: 0, v: { rel: 0 }, ease: 'linear' },
          { t: 1, v: { rel: 360 } },
        ],
      },
    ],
  },
  {
    id: 'loops.swing-loop',
    name: 'Swing Loop',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 36,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.rotation',
        keys: [
          { t: 0, v: { rel: -8 }, ease: 'sine-in-out' },
          { t: 0.5, v: { rel: 8 }, ease: 'sine-in-out' },
          { t: 1, v: { rel: -8 } },
        ],
      },
    ],
  },
  {
    id: 'loops.bob',
    name: 'Bob',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 20,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0, 0] }, ease: 'quad-out' },
          { t: 0.5, v: { rel: [0, -0.03] }, ease: 'quad-in' },
          { t: 1, v: { rel: [0, 0] } },
        ],
      },
    ],
  },
  {
    id: 'loops.heartbeat',
    name: 'Heartbeat',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 30,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 1 }, ease: 'quad-out' },
          { t: 0.14, v: { mul: 1.12 }, ease: 'quad-in' },
          { t: 0.28, v: { mul: 1 }, ease: 'quad-out' },
          { t: 0.42, v: { mul: 1.09 }, ease: 'quad-in' },
          { t: 0.6, v: { mul: 1 }, ease: 'linear' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'loops.flicker',
    name: 'Flicker',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 12,
    intensityScales: [],
    channels: [
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 1 }, ease: 'linear' },
          { t: 0.25, v: { mul: 0.65 }, ease: 'linear' },
          { t: 0.5, v: { mul: 1 }, ease: 'linear' },
          { t: 0.75, v: { mul: 0.8 }, ease: 'linear' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'loops.jelly',
    name: 'Jelly',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 24,
    intensityScales: ['mul'],
    channels: [
      {
        channel: 'motion.scale',
        keys: [
          { t: 0, v: { mul: 1 }, ease: 'sine-in-out' },
          { t: 0.25, v: { mul: 0.94 }, ease: 'sine-in-out' },
          { t: 0.5, v: { mul: 1.06 }, ease: 'sine-in-out' },
          { t: 0.75, v: { mul: 0.97 }, ease: 'sine-in-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
      {
        channel: 'motion.scaleWidth',
        keys: [
          { t: 0, v: { mul: 1 }, ease: 'sine-in-out' },
          { t: 0.25, v: { mul: 1.07 }, ease: 'sine-in-out' },
          { t: 0.5, v: { mul: 0.94 }, ease: 'sine-in-out' },
          { t: 0.75, v: { mul: 1.03 }, ease: 'sine-in-out' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'loops.orbit',
    name: 'Orbit',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 48,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [0.02, 0] }, ease: 'sine-in-out' },
          { t: 0.25, v: { rel: [0, 0.02] }, ease: 'sine-in-out' },
          { t: 0.5, v: { rel: [-0.02, 0] }, ease: 'sine-in-out' },
          { t: 0.75, v: { rel: [0, -0.02] }, ease: 'sine-in-out' },
          { t: 1, v: { rel: [0.02, 0] } },
        ],
      },
    ],
  },
  {
    id: 'loops.drift',
    name: 'Drift',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 90,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.position',
        keys: [
          { t: 0, v: { rel: [-0.015, 0] }, ease: 'sine-in-out' },
          { t: 0.5, v: { rel: [0.015, -0.008] }, ease: 'sine-in-out' },
          { t: 1, v: { rel: [-0.015, 0] } },
        ],
      },
    ],
  },
  {
    id: 'loops.tilt',
    name: 'Tilt',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 40,
    intensityScales: ['rel'],
    channels: [
      {
        channel: 'motion.rotation',
        keys: [
          { t: 0, v: { rel: 0 }, ease: 'sine-in-out' },
          { t: 0.25, v: { rel: 4 }, ease: 'sine-in-out' },
          { t: 0.75, v: { rel: -4 }, ease: 'sine-in-out' },
          { t: 1, v: { rel: 0 } },
        ],
      },
    ],
  },
  {
    id: 'loops.blink',
    name: 'Blink',
    category: 'loops',
    kind: 'loop',
    targets: ALL_TARGETS,
    loopPeriodFrames: 24,
    intensityScales: [],
    channels: [
      {
        channel: 'opacity.opacity',
        keys: [
          { t: 0, v: { mul: 1 }, ease: 'linear' },
          { t: 0.45, v: { mul: 1 }, ease: 'linear' },
          { t: 0.5, v: { mul: 0 }, ease: 'linear' },
          { t: 0.95, v: { mul: 0 }, ease: 'linear' },
          { t: 1, v: { mul: 1 } },
        ],
      },
    ],
  },
  {
    id: 'loops.glow-pulse',
    name: 'Glow Pulse',
    category: 'loops',
    kind: 'loop',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Glow Intensity'],
    loopPeriodFrames: 36,
    intensityScales: ['abs'],
    channels: [
      {
        channel: 'mogrt:TX Glow Intensity',
        keys: [
          { t: 0, v: { abs: 20 }, ease: 'sine-in-out' },
          { t: 0.5, v: { abs: 85 }, ease: 'sine-in-out' },
          { t: 1, v: { abs: 20 } },
        ],
      },
    ],
  },
] as const;
