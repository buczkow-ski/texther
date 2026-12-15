// spec: FEATURES §4.3, §4.5, §15.3
import type { InterpType } from '../premiere/interp';
import type { FrameRate } from '../time/framerate';
import { framesToTicks } from '../time/ticks';
import { bakeSegments, type BakeDensity, type BakeSegmentOptions, type BakeValue } from './bake';
import { resolveCurve, type CurveRef } from './curves';
import type { AnimationRecipe, ChannelId, RecipeKey, RecipeValue } from './recipe';

export type ParamValue = number | boolean | string | number[];

export interface ClipRefShape {
  sequenceId: string;
  trackType: 'video' | 'audio';
  trackIndex: number;
  clipIndex: number;
  nodeId: string;
}

export interface ParamRefShape extends ClipRefShape {
  componentIndex: number;
  matchName: string;
  paramIndex: number;
  displayName: string;
}

export interface KeyframeWireShape {
  ticks: string;
  value: ParamValue;
  interp?: InterpType;
}

export type ParamWriteOp =
  | { op: 'setStatic'; param: ParamRefShape; value: ParamValue }
  | { op: 'setKeys'; param: ParamRefShape; keys: KeyframeWireShape[]; clearRange?: [string, string] }
  | { op: 'setTimeVarying'; param: ParamRefShape; on: boolean };

export interface ClipTiming {
  startTicks: bigint;
  endTicks: bigint;
}

export type CurrentValues = Partial<Record<ChannelId, BakeValue>>;

export interface CompileRecipeOptions {
  direction: 'in' | 'out' | 'loop';
  frames: number;
  ease?: CurveRef;
  intensity: number;
  clip: ClipTiming;
  current?: CurrentValues;
  frameRate: FrameRate;
  density?: BakeDensity;
  clipRef?: ClipRefShape;
  resolveParam?: (channel: ChannelId) => ParamRefShape | null;
}

const DEFAULT_CLIP_REF: ClipRefShape = {
  sequenceId: 'seq_default',
  trackType: 'video',
  trackIndex: 0,
  clipIndex: 0,
  nodeId: 'clip_default',
};

const BUILTIN_CHANNEL_META: Readonly<
  Record<string, { matchName: string; displayName: string; componentIndex: number; paramIndex: number; defaultVal: BakeValue }>
> = {
  'motion.position': {
    matchName: 'AE.ADBE Motion',
    displayName: 'Position',
    componentIndex: 0,
    paramIndex: 0,
    defaultVal: [0.5, 0.5],
  },
  'motion.scale': {
    matchName: 'AE.ADBE Motion',
    displayName: 'Scale',
    componentIndex: 0,
    paramIndex: 1,
    defaultVal: 100,
  },
  'motion.scaleWidth': {
    matchName: 'AE.ADBE Motion',
    displayName: 'Scale Width',
    componentIndex: 0,
    paramIndex: 2,
    defaultVal: 100,
  },
  'motion.rotation': {
    matchName: 'AE.ADBE Motion',
    displayName: 'Rotation',
    componentIndex: 0,
    paramIndex: 4,
    defaultVal: 0,
  },
  'motion.anchor': {
    matchName: 'AE.ADBE Motion',
    displayName: 'Anchor Point',
    componentIndex: 0,
    paramIndex: 5,
    defaultVal: [0.5, 0.5],
  },
  'opacity.opacity': {
    matchName: 'AE.ADBE Opacity',
    displayName: 'Opacity',
    componentIndex: 1,
    paramIndex: 0,
    defaultVal: 100,
  },
  'transform.position': {
    matchName: 'AE.ADBE Geometry2',
    displayName: 'Position',
    componentIndex: 2,
    paramIndex: 1,
    defaultVal: [0.5, 0.5],
  },
  'transform.scale': {
    matchName: 'AE.ADBE Geometry2',
    displayName: 'Scale Height',
    componentIndex: 2,
    paramIndex: 2,
    defaultVal: 100,
  },
  'transform.skew': {
    matchName: 'AE.ADBE Geometry2',
    displayName: 'Skew',
    componentIndex: 2,
    paramIndex: 4,
    defaultVal: 0,
  },
  'transform.rotation': {
    matchName: 'AE.ADBE Geometry2',
    displayName: 'Rotation',
    componentIndex: 2,
    paramIndex: 6,
    defaultVal: 0,
  },
  'transform.opacity': {
    matchName: 'AE.ADBE Geometry2',
    displayName: 'Opacity',
    componentIndex: 2,
    paramIndex: 7,
    defaultVal: 100,
  },
  'transform.shutter': {
    matchName: 'AE.ADBE Geometry2',
    displayName: 'Shutter Angle',
    componentIndex: 2,
    paramIndex: 9,
    defaultVal: 0,
  },
};

function defaultResolveParam(channel: ChannelId, clipRef: ClipRefShape): ParamRefShape {
  const builtin = BUILTIN_CHANNEL_META[channel];
  if (builtin) {
    return {
      ...clipRef,
      componentIndex: builtin.componentIndex,
      matchName: builtin.matchName,
      paramIndex: builtin.paramIndex,
      displayName: builtin.displayName,
    };
  }
  if (channel.startsWith('effect:')) {
    const parts = channel.split(':');
    const matchName = parts[1] ?? 'AE.ADBE Unknown';
    const displayName = parts.slice(2).join(':') || 'Value';
    return {
      ...clipRef,
      componentIndex: 3,
      matchName,
      paramIndex: 0,
      displayName,
    };
  }
  if (channel.startsWith('mogrt:')) {
    const controlName = channel.slice('mogrt:'.length);
    return {
      ...clipRef,
      componentIndex: 4,
      matchName: 'AE.ADBE Essential Graphics',
      paramIndex: 0,
      displayName: controlName,
    };
  }
  return {
    ...clipRef,
    componentIndex: 0,
    matchName: 'AE.ADBE Motion',
    paramIndex: 0,
    displayName: channel,
  };
}

function defaultChannelValue(channel: ChannelId): BakeValue {
  const builtin = BUILTIN_CHANNEL_META[channel];
  if (builtin) {
    return Array.isArray(builtin.defaultVal)
      ? [builtin.defaultVal[0], builtin.defaultVal[1]]
      : builtin.defaultVal;
  }
  return 0;
}

function evalRecipeValue(
  rv: RecipeValue,
  currentVal: BakeValue,
  intensity: number,
  scales: readonly ('rel' | 'mul' | 'abs')[],
): BakeValue {
  const factor = Number.isFinite(intensity) && intensity > 0 ? intensity : 1;

  if ('rel' in rv) {
    const scale = scales.includes('rel') ? factor : 1;
    if (Array.isArray(rv.rel)) {
      const cx = Array.isArray(currentVal) ? currentVal[0] : currentVal;
      const cy = Array.isArray(currentVal) ? currentVal[1] : currentVal;
      return [cx + rv.rel[0] * scale, cy + rv.rel[1] * scale];
    }
    const cur = Array.isArray(currentVal) ? currentVal[0] : currentVal;
    return cur + rv.rel * scale;
  }

  if ('mul' in rv) {
    const scale = scales.includes('mul') ? factor : 1;
    const applyMul = (m: number): number => {
      if (scale === 1) return m;
      const adjusted = 1 + (m - 1) * scale;
      return Math.max(0, adjusted);
    };
    if (Array.isArray(rv.mul)) {
      const cx = Array.isArray(currentVal) ? currentVal[0] : currentVal;
      const cy = Array.isArray(currentVal) ? currentVal[1] : currentVal;
      return [cx * applyMul(rv.mul[0]), cy * applyMul(rv.mul[1])];
    }
    const cur = Array.isArray(currentVal) ? currentVal[0] : currentVal;
    return cur * applyMul(rv.mul);
  }

  // abs
  const scale = scales.includes('abs') ? factor : 1;
  if (Array.isArray(rv.abs)) {
    return [rv.abs[0] * scale, rv.abs[1] * scale];
  }
  return rv.abs * scale;
}

function mirrorKeysForOut(keys: readonly RecipeKey[]): RecipeKey[] {
  // Time-reverse: t -> 1 - t, keeping outgoing curve of each reversed segment
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  const reversed: RecipeKey[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const k = sorted[i]!;
    const prevKey = sorted[i - 1];
    const nextEntry: RecipeKey = {
      t: Math.max(0, Math.min(1, 1 - k.t)),
      v: k.v,
    };
    if (prevKey?.ease !== undefined) {
      nextEntry.ease = prevKey.ease;
    }
    reversed.push(nextEntry);
  }
  return reversed;
}

function roundVal(v: BakeValue): ParamValue {
  if (Array.isArray(v)) {
    return [Math.round(v[0] * 1e6) / 1e6, Math.round(v[1] * 1e6) / 1e6];
  }
  return Math.round(v * 1e6) / 1e6;
}

/**
 * Compiles an AnimationRecipe into Premiere `ParamWriteOp[]` with baked linear keyframes.
 */
export function compileRecipe(
  recipe: AnimationRecipe,
  opts: CompileRecipeOptions,
): ParamWriteOp[] {
  const { clip, frameRate, intensity } = opts;
  const clipDurationTicks = clip.endTicks - clip.startTicks;
  if (clipDurationTicks <= 0n) return [];

  const tpf = frameRate.ticksPerFrame;
  const clipRef = opts.clipRef ?? DEFAULT_CLIP_REF;
  const density: BakeDensity = opts.density ?? '1f';
  const ops: ParamWriteOp[] = [];

  const isLoop = opts.direction === 'loop' || recipe.kind === 'loop';

  for (const ch of recipe.channels) {
    if (ch.keys.length === 0) continue;

    const paramRef = opts.resolveParam
      ? opts.resolveParam(ch.channel)
      : defaultResolveParam(ch.channel, clipRef);
    if (!paramRef) continue;

    const curVal = opts.current?.[ch.channel] ?? defaultChannelValue(ch.channel);
    const bakeInputs: BakeSegmentOptions[] = [];

    let clearStart: bigint;
    let clearEnd: bigint;

    if (isLoop) {
      const periodFrames = Math.max(2, Math.round(recipe.loopPeriodFrames ?? opts.frames));
      const periodTicks = framesToTicks(periodFrames, frameRate);
      clearStart = clip.startTicks;
      clearEnd = clip.endTicks;

      const sortedKeys = [...ch.keys].sort((a, b) => a.t - b.t);
      let cycleStart = clip.startTicks;
      let cycleIndex = 0;

      while (cycleStart < clip.endTicks) {
        const useReversed = Boolean(recipe.pingPong) && cycleIndex % 2 === 1;
        const cycleKeys = useReversed ? mirrorKeysForOut(sortedKeys) : sortedKeys;

        for (let i = 0; i < cycleKeys.length - 1; i++) {
          const k0 = cycleKeys[i]!;
          const k1 = cycleKeys[i + 1]!;
          const rawT0 =
            cycleStart + BigInt(Math.round(k0.t * periodFrames)) * tpf;
          const rawT1 =
            cycleStart + BigInt(Math.round(k1.t * periodFrames)) * tpf;
          if (rawT0 >= clip.endTicks) break;
          const segT0 = rawT0 < clip.startTicks ? clip.startTicks : rawT0;
          const segT1 = rawT1 > clip.endTicks ? clip.endTicks : rawT1;
          if (segT1 <= segT0) continue;

          const curveRes = resolveCurve(opts.ease ?? k0.ease);
          const curve = curveRes.ok ? curveRes.value : ([0, 0, 1, 1] as const);

          bakeInputs.push({
            t0Ticks: segT0,
            v0: evalRecipeValue(k0.v, curVal, intensity, recipe.intensityScales),
            t1Ticks: segT1,
            v1: evalRecipeValue(k1.v, curVal, intensity, recipe.intensityScales),
            curve,
            frameRate,
            density,
          });
        }

        cycleStart += periodTicks;
        cycleIndex += 1;
      }
    } else {
      const reqFrames = Math.max(1, Math.round(opts.frames));
      const reqTicks = framesToTicks(reqFrames, frameRate);
      const windowTicks = reqTicks > clipDurationTicks ? clipDurationTicks : reqTicks;
      const windowFrames = Math.max(1, Number(windowTicks / tpf));

      const windowStart =
        opts.direction === 'in' ? clip.startTicks : clip.endTicks - windowTicks;
      const windowEnd = windowStart + windowTicks;
      clearStart = windowStart;
      clearEnd = windowEnd;

      const sorted = [...ch.keys].sort((a, b) => a.t - b.t);
      const effectiveKeys = opts.direction === 'out' ? mirrorKeysForOut(sorted) : sorted;

      for (let i = 0; i < effectiveKeys.length - 1; i++) {
        const k0 = effectiveKeys[i]!;
        const k1 = effectiveKeys[i + 1]!;
        const segT0 = windowStart + BigInt(Math.round(k0.t * windowFrames)) * tpf;
        const segT1 =
          i === effectiveKeys.length - 2 && k1.t >= 1
            ? windowEnd
            : windowStart + BigInt(Math.round(k1.t * windowFrames)) * tpf;

        if (segT1 < segT0) continue;

        const curveRes = resolveCurve(opts.ease ?? k0.ease);
        const curve = curveRes.ok ? curveRes.value : ([0, 0, 1, 1] as const);

        bakeInputs.push({
          t0Ticks: segT0,
          v0: evalRecipeValue(k0.v, curVal, intensity, recipe.intensityScales),
          t1Ticks: segT1,
          v1: evalRecipeValue(k1.v, curVal, intensity, recipe.intensityScales),
          curve,
          frameRate,
          density,
        });
      }
    }

    if (bakeInputs.length === 0) {
      const onlyKey = ch.keys[0]!;
      ops.push({
        op: 'setStatic',
        param: paramRef,
        value: roundVal(evalRecipeValue(onlyKey.v, curVal, intensity, recipe.intensityScales)),
      });
      continue;
    }

    const baked = bakeSegments(bakeInputs);
    const keys: KeyframeWireShape[] = baked.keys.map((bk) => ({
      ticks: bk.ticks.toString(),
      value: roundVal(bk.value),
      interp: bk.interp,
    }));

    ops.push({
      op: 'setKeys',
      param: paramRef,
      keys,
      clearRange: [clearStart.toString(), clearEnd.toString()],
    });
  }

  return ops;
}
