// spec: FEATURES §4.2, PLAN Phase 5
import { createId, type IdFactory } from '../util/ids';
import { err, ok, type Result } from '../util/result';
import { isValidCubicBezier } from './bezier';
import type { CurveRef } from './curves';

export interface AnimationSlotConfig {
  id: string;
  frames: number;
  ease?: CurveRef;
  intensity: number;
}

export interface AnimationProfile {
  format: 'texther.animation-profile';
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  in?: AnimationSlotConfig;
  out?: AnimationSlotConfig;
  loop?: AnimationSlotConfig;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function validateSlot(
  slotName: 'in' | 'out' | 'loop',
  raw: unknown,
  knownIds?: ReadonlySet<string>,
): Result<AnimationSlotConfig, string> {
  if (!isRecord(raw)) return err(`profile.${slotName} must be an object`);
  const id = raw['id'];
  if (typeof id !== 'string' || id.trim().length === 0) {
    return err(`profile.${slotName}.id must be a non-empty string`);
  }
  if (knownIds && !knownIds.has(id)) {
    return err(`profile.${slotName}.id "${id}" is not a known animation recipe`);
  }
  const frames = raw['frames'];
  if (typeof frames !== 'number' || !Number.isInteger(frames) || frames < 2 || frames > 600) {
    return err(`profile.${slotName}.frames must be an integer in [2, 600]`);
  }
  const intensity = raw['intensity'];
  if (
    typeof intensity !== 'number' ||
    !Number.isFinite(intensity) ||
    intensity < 0.25 ||
    intensity > 2
  ) {
    return err(`profile.${slotName}.intensity must be a finite number in [0.25, 2]`);
  }
  const out: AnimationSlotConfig = { id, frames, intensity };
  const ease = raw['ease'];
  if (ease !== undefined) {
    if (typeof ease === 'string') {
      if (ease.trim().length === 0) {
        return err(`profile.${slotName}.ease must be a non-empty preset ID or cubic-bezier tuple`);
      }
      out.ease = ease;
    } else if (isValidCubicBezier(ease)) {
      out.ease = ease;
    } else {
      return err(`profile.${slotName}.ease must be a valid CurveRef`);
    }
  }
  return ok(out);
}

export function validateAnimationProfile(
  x: unknown,
  knownAnimationIds?: ReadonlySet<string>,
): Result<AnimationProfile, string> {
  if (!isRecord(x)) return err('AnimationProfile must be an object');
  if (x['format'] !== 'texther.animation-profile') {
    return err('AnimationProfile.format must be "texther.animation-profile"');
  }
  if (x['version'] !== 1) return err('AnimationProfile.version must be 1');
  if (typeof x['id'] !== 'string' || x['id'].trim().length === 0) {
    return err('AnimationProfile.id must be a non-empty string');
  }
  if (typeof x['name'] !== 'string' || x['name'].trim().length === 0) {
    return err('AnimationProfile.name must be a non-empty string');
  }
  if (typeof x['createdAt'] !== 'string' || Number.isNaN(Date.parse(x['createdAt']))) {
    return err('AnimationProfile.createdAt must be a valid ISO timestamp');
  }
  if (typeof x['updatedAt'] !== 'string' || Number.isNaN(Date.parse(x['updatedAt']))) {
    return err('AnimationProfile.updatedAt must be a valid ISO timestamp');
  }

  const profile: AnimationProfile = {
    format: 'texther.animation-profile',
    version: 1,
    id: x['id'],
    name: x['name'],
    createdAt: x['createdAt'],
    updatedAt: x['updatedAt'],
  };

  let slotCount = 0;
  for (const slotName of ['in', 'out', 'loop'] as const) {
    if (x[slotName] !== undefined) {
      const slotRes = validateSlot(slotName, x[slotName], knownAnimationIds);
      if (!slotRes.ok) return slotRes;
      profile[slotName] = slotRes.value;
      slotCount += 1;
    }
  }

  if (slotCount === 0) {
    return err('AnimationProfile must define at least one of in, out, or loop');
  }

  return ok(profile);
}

export interface CreateAnimationProfileOptions {
  id?: string;
  name: string;
  nowIso?: string;
  in?: AnimationSlotConfig;
  out?: AnimationSlotConfig;
  loop?: AnimationSlotConfig;
  idFactory?: IdFactory;
}

export function createAnimationProfile(
  opts: CreateAnimationProfileOptions,
): Result<AnimationProfile, string> {
  const now = opts.nowIso ?? '1970-01-01T00:00:00.000Z';
  const id = opts.id ?? (opts.idFactory ? opts.idFactory.next('prof') : createId('prof'));
  const candidate: Record<string, unknown> = {
    format: 'texther.animation-profile',
    version: 1,
    id,
    name: opts.name,
    createdAt: now,
    updatedAt: now,
  };
  if (opts.in !== undefined) candidate['in'] = opts.in;
  if (opts.out !== undefined) candidate['out'] = opts.out;
  if (opts.loop !== undefined) candidate['loop'] = opts.loop;
  return validateAnimationProfile(candidate);
}
