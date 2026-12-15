import { bakeSegment, type BakeValue } from '../animation/bake';
import type { ParamRefShape, ParamWriteOp } from '../animation/compile';
import { getCurvePreset } from '../animation/curves';
import type { RecipeValue } from '../animation/recipe';
import { PREMIERE_EFFECT_NAMES, PREMIERE_PARAM_ALIASES } from '../premiere/effect-names';
import type { FrameRate } from '../time/framerate';
import { secondsToTicks, snapTicksToFrame } from '../time/ticks';
import { err, ok, type Result } from '../util/result';

const shortcuts = {
  motion: 'AE.ADBE Motion',
  opacity: 'AE.ADBE Opacity',
  transform: 'AE.ADBE Geometry2',
} as const;

export type LibraryChannel =
  | 'motion.position'
  | 'motion.scale'
  | 'motion.scaleWidth'
  | 'motion.rotation'
  | 'motion.anchorPoint'
  | 'opacity.opacity'
  | `transform.${'position' | 'anchorPoint' | 'scale' | 'scaleHeight' | 'scaleWidth' | 'skew' | 'rotation' | 'opacity' | 'shutterAngle'}`
  | `effect.${string}.${string}`;

const modes = ['in', 'out', 'in-out', 'transition', 'loop'] as const;
export interface LibraryPresetDefinition {
  version: 1;
  id: string;
  name: string;
  mode: (typeof modes)[number];
  durationSec: number;
  requiredEffects: string[];
  channels: {
    channel: LibraryChannel;
    /** Ease belongs to the outgoing segment. Positions are normalized Premiere coordinates. */
    keys: { t: number; v: RecipeValue; ease?: string }[];
  }[];
  /** Static CSS identifiers only. No style text is evaluated. */
  previewClass?: string;
  previewKeyframes?: string;
}

export interface LibraryPresetContext {
  clipStartTicks: string;
  clipEndTicks: string;
  frameRate: FrameRate;
  playheadTicks?: string;
  resolveParam(channel: LibraryChannel): ParamRefShape | null;
  currentValues?: Partial<Record<LibraryChannel, BakeValue>>;
}

const curveAliases = new Map([
  ['easeOutCubic', 'cubic-out'],
  ['easeInCubic', 'cubic-in'],
  ['easeInOutCubic', 'cubic-in-out'],
  ['easeInOutQuint', 'quint-in-out'],
  ['easeOutQuint', 'quint-out'],
  ['backOut', 'back-out'],
]);

function curve(id = 'linear') {
  return getCurvePreset(curveAliases.get(id) ?? id);
}

export function libraryChannelTarget(channel: LibraryChannel) {
  const split = channel.lastIndexOf('.');
  const prefix = channel.slice(0, split);
  const matchName = prefix.startsWith('effect.')
    ? prefix.slice('effect.'.length)
    : shortcuts[prefix as keyof typeof shortcuts];
  return { matchName, param: channel.slice(split + 1) };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validValue(value: unknown, point: boolean): boolean {
  if (!record(value) || Object.keys(value).length !== 1) return false;
  const key = Object.keys(value)[0]!;
  if (!['abs', 'mul', 'rel'].includes(key)) return false;
  const n = value[key];
  return point ? Array.isArray(n) && n.length === 2 && n.every(Number.isFinite) : Number.isFinite(n);
}

export function validateLibraryPreset(input: unknown): Result<LibraryPresetDefinition, string[]> {
  if (!record(input)) return err(['Expected a preset object']);
  const errors: string[] = [];
  if (input.version !== 1) errors.push('Expected version 1');
  for (const field of ['id', 'name']) {
    const value = input[field];
    if (typeof value !== 'string' || !value.trim()) errors.push(`Invalid ${field}`);
  }
  for (const field of ['previewClass', 'previewKeyframes']) {
    const value = input[field];
    if (value !== undefined && (typeof value !== 'string' || !/^[a-z][a-z0-9-]*$/i.test(value)))
      errors.push(`Invalid ${field}`);
  }
  if (!modes.some((m) => m === input.mode)) errors.push('Unknown mode');
  if (typeof input.durationSec !== 'number' || !Number.isFinite(input.durationSec) || input.durationSec <= 0)
    errors.push('Invalid durationSec');

  const effects = new Set<string>();
  if (!Array.isArray(input.requiredEffects)) errors.push('Missing requiredEffects');
  else
    for (const effect of input.requiredEffects) {
      if (
        typeof effect !== 'string' ||
        !PREMIERE_EFFECT_NAMES.some((e) => e.matchName === effect) ||
        effects.has(effect)
      )
        errors.push('Unknown or duplicate required effect');
      else effects.add(effect);
    }
  const seen = new Set<string>();
  if (!Array.isArray(input.channels) || !input.channels.length) return err([...errors, 'Missing channels']);
  for (const [index, ch] of input.channels.entries()) {
    const path = `channels[${index}]`;
    if (
      !record(ch) ||
      typeof ch.channel !== 'string' ||
      !/^(motion|opacity|transform|effect\..+)\.[^.]+$/.test(ch.channel)
    ) {
      errors.push(`${path}: invalid channel`);
      continue;
    }
    const { matchName, param } = libraryChannelTarget(ch.channel as LibraryChannel);
    const target = `${matchName}.${param}`;
    if (
      !effects.has(matchName) ||
      seen.has(target) ||
      ['uniformScale', 'useCompShutterAngle'].includes(param) ||
      !PREMIERE_PARAM_ALIASES.some((p) => p.effectMatchName === matchName && p.canonical === param)
    )
      errors.push(`${path}: undeclared, duplicate or unsupported parameter ${target}`);
    seen.add(target);
    if (!Array.isArray(ch.keys) || ch.keys.length < 2) {
      errors.push(`${path}: expected at least two keys`);
      continue;
    }
    let previous = -1;
    for (const [i, key] of ch.keys.entries()) {
      if (
        !record(key) ||
        typeof key.t !== 'number' ||
        !Number.isFinite(key.t) ||
        key.t <= previous ||
        key.t > 1 ||
        (i === 0 && key.t !== 0) ||
        (i === ch.keys.length - 1 && key.t !== 1) ||
        !validValue(key.v, param === 'position' || param === 'anchorPoint') ||
        (key.ease !== undefined && (typeof key.ease !== 'string' || !curve(key.ease)))
      ) {
        errors.push(`${path}.keys[${i}]: invalid time, value or curve`);
        continue;
      }
      previous = key.t;
    }
  }
  for (const effect of effects) {
    if (![...seen].some((target) => target.startsWith(effect + '.'))) errors.push(`Unused effect ${effect}`);
  }
  return errors.length ? err(errors) : ok(input as unknown as LibraryPresetDefinition);
}

function resolveValue(v: RecipeValue, base: BakeValue): BakeValue {
  if ('abs' in v) return v.abs;
  const n = 'mul' in v ? v.mul : v.rel;
  const apply = (a: number, b: number) => ('mul' in v ? a * b : a + b);
  if (Array.isArray(n) && Array.isArray(base)) return [apply(base[0], n[0]), apply(base[1], n[1])];
  if (typeof n === 'number' && typeof base === 'number') return apply(base, n);
  throw new TypeError('Preset value and parameter dimensions differ');
}

function interpolate(a: BakeValue, b: BakeValue, t: number): BakeValue {
  const lerp = (x: number, y: number) => x + (y - x) * t;
  if (typeof a === 'number' && typeof b === 'number') return lerp(a, b);
  if (Array.isArray(a) && Array.isArray(b)) return [lerp(a[0], b[0]), lerp(a[1], b[1])];
  throw new TypeError('Preset key dimensions differ');
}

/** Authored in chronological order, including exits. Transitions surround the playhead
 * within a single clip. In-out envelopes start at the playhead. Loops keep a constant period. */
export function compileLibraryPreset(
  preset: LibraryPresetDefinition,
  ctx: LibraryPresetContext,
): { requiredEffects: string[]; ops: ParamWriteOp[] } {
  const ops: ParamWriteOp[] = [];
  const result = { requiredEffects: [...preset.requiredEffects], ops };
  const start = BigInt(ctx.clipStartTicks);
  const end = BigInt(ctx.clipEndTicks);
  const rate = ctx.frameRate;
  const frame = rate.ticksPerFrame;
  if (end <= start || frame <= 0n) return result;
  const requested = secondsToTicks(preset.durationSec, rate);
  const period = requested > 0n ? requested : frame;
  const duration = period < end - start ? period : end - start;
  const playhead = ctx.playheadTicks === undefined ? start : snapTicksToFrame(ctx.playheadTicks, rate);
  let from = start;
  if (preset.mode === 'out') from = end - duration;
  if (preset.mode === 'transition' || preset.mode === 'in-out') {
    from = playhead - (preset.mode === 'transition' ? (duration / frame / 2n) * frame : 0n);
    if (from < start) from = start;
    if (from > end - duration) from = end - duration;
  }
  const loop = preset.mode === 'loop';
  const until = loop ? end : from + duration;
  const span = loop ? period : duration;

  for (const { channel, keys } of preset.channels) {
    const param = ctx.resolveParam(channel);
    if (!param) continue;
    const name = libraryChannelTarget(channel).param;
    const base =
      ctx.currentValues?.[channel] ??
      (name === 'position' || name === 'anchorPoint'
        ? [0.5, 0.5]
        : name.startsWith('scale') || name === 'opacity'
          ? 100
          : 0);
    const values = new Map<bigint, BakeValue>();
    // Collapse coincident frame positions before baking short clips.
    const points = new Map<bigint, (typeof keys)[number]>();
    for (const key of keys) {
      const offset = key.t === 1 ? span : BigInt(Math.round(key.t * Number(span / frame))) * frame;
      if (offset > 0n || !points.has(0n)) points.set(offset, key);
    }
    const entries = [...points];
    for (let i = 1; i < entries.length; i++) {
      const [a, left] = entries[i - 1]!;
      const [b, right] = entries[i]!;
      const baked = bakeSegment({
        t0Ticks: from + a,
        t1Ticks: from + b,
        v0: resolveValue(left.v, base),
        v1: resolveValue(right.v, base),
        curve: curve(left.ease)!.bezier,
        frameRate: rate,
        density: 'adaptive',
      });
      for (const key of baked.keys) values.set(key.ticks, key.value);
    }
    const wire: { ticks: string; value: BakeValue; interp: 'linear' }[] = [];
    for (let shift = 0n; from + shift < until; shift += span) {
      for (const [ticks, value] of values) {
        // A clip may end partway through a loop, including inside a linear segment
        // with no baked intermediate samples. Preserve the phase at that cut.
        if (ticks + shift > until) {
          const previous = wire[wire.length - 1];
          if (previous && BigInt(previous.ticks) < until) {
            const last = BigInt(previous.ticks);
            const t = Number(until - last) / Number(ticks + shift - last);
            wire.push({
              ticks: String(until),
              value: interpolate(previous.value, value, t),
              interp: 'linear',
            });
          }
          break;
        }
        if (shift && ticks === from) continue;
        wire.push({ ticks: String(ticks + shift), value, interp: 'linear' as const });
      }
    }
    ops.push({ op: 'setKeys', param, keys: wire, clearRange: [String(from), String(until)] });
  }
  return result;
}
