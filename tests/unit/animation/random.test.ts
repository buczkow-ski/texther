// spec: FEATURES §4.2, PLAN Phase 5
import { describe, expect, it } from 'vitest';
import { ANIMATION_CATALOG } from '../../../src/core/animation/catalog/index';
import {
  createAnimationProfile,
  validateAnimationProfile,
} from '../../../src/core/animation/profiles';
import {
  pickRandomAnimation,
  pickRandomAnimationsForClips,
} from '../../../src/core/animation/random';
import { createIdFactory } from '../../../src/core/util/ids';

describe('FEATURES §4.2 Random animation picker & AnimationProfile validation', () => {
  it('is 100% reproducible from seed and respects category/target/kind filters', () => {
    const a = pickRandomAnimationsForClips(ANIMATION_CATALOG, 8, {
      seed: 4242,
      categories: ['moves', 'effects'],
      target: 'clip',
      kind: 'in',
    });
    const b = pickRandomAnimationsForClips(ANIMATION_CATALOG, 8, {
      seed: 4242,
      categories: ['moves', 'effects'],
      target: 'clip',
      kind: 'in',
    });
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(a.value.map((r) => r.id)).toEqual(b.value.map((r) => r.id));
      // No adjacent duplicates when pool > 1
      for (let i = 1; i < a.value.length; i++) {
        expect(a.value[i]!.id).not.toBe(a.value[i - 1]!.id);
      }
      // Every picked recipe matches filters
      for (const r of a.value) {
        expect(['moves', 'effects']).toContain(r.category);
        expect(r.targets).toContain('clip');
        expect(r.kind).not.toBe('loop');
      }
    }

    // Different seed produces a different selection
    const c = pickRandomAnimationsForClips(ANIMATION_CATALOG, 8, {
      seed: 9999,
      categories: ['moves', 'effects'],
      target: 'clip',
      kind: 'in',
    });
    expect(c.ok).toBe(true);
    if (a.ok && c.ok) {
      expect(a.value.map((r) => r.id)).not.toEqual(c.value.map((r) => r.id));
    }
  });

  it('returns an error when no recipes match filters', () => {
    const empty = pickRandomAnimation(ANIMATION_CATALOG, {
      seed: 1,
      categories: ['letters'],
      target: 'clip', // letters only support text-mogrt
    });
    expect(empty.ok).toBe(false);
  });

  it('creates and validates AnimationProfiles and rejects invalid profiles', () => {
    const knownIds = new Set(ANIMATION_CATALOG.map((r) => r.id));
    const created = createAnimationProfile({
      name: 'Snappy Pop + Fade',
      nowIso: '2026-12-02T12:00:00.000Z',
      idFactory: createIdFactory(10),
      in: { id: 'move.pop', frames: 12, ease: 'back-out', intensity: 1.2 },
      out: { id: 'effects.fade', frames: 8, ease: [0.333, 0, 0.667, 1], intensity: 1 },
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      const revalidated = validateAnimationProfile(created.value, knownIds);
      expect(revalidated.ok).toBe(true);
    }

    // Reject profile with no slots
    expect(
      createAnimationProfile({ name: 'Empty', nowIso: '2026-12-02T12:00:00.000Z' }).ok,
    ).toBe(false);

    // Reject unknown animation id when knownIds provided
    expect(
      validateAnimationProfile(
        {
          format: 'texther.animation-profile',
          version: 1,
          id: 'p1',
          name: 'Bad',
          createdAt: '2026-12-02T12:00:00.000Z',
          updatedAt: '2026-12-02T12:00:00.000Z',
          in: { id: 'move.nonexistent', frames: 12, intensity: 1 },
        },
        knownIds,
      ).ok,
    ).toBe(false);
  });
});
