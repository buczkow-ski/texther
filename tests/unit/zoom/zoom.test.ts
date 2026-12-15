// spec: FEATURES §15, PLAN Phase 11
import { describe, expect, it } from 'vitest';
import {
  applyZoomTransformToPoint,
  buildProportionalBox,
  clampZoomBox,
  normBoxToZoomTransform,
  pixelBoxToZoomTransform,
  zoomTransformToNormBox,
} from '../../../src/core/zoom/box-math';
import {
  computeInfinityChain,
  computeInfinityPair,
  verifyInfinityContinuity,
} from '../../../src/core/zoom/infinity';
import { pickZoomSfx, type SfxCandidate } from '../../../src/core/zoom/sfx-pick';

describe('FEATURES §15 Zoom box math', () => {
  const frame = { w: 1920, h: 1080 };

  it('maps box center to frame center and sets scale = frameW / boxW', () => {
    const boxPx = { x: 480, y: 270, w: 640, h: 360 };
    const tfRes = pixelBoxToZoomTransform(boxPx, frame);
    expect(tfRes.ok).toBe(true);
    if (!tfRes.ok) return;

    expect(tfRes.value.scaleFactor).toBeCloseTo(frame.w / boxPx.w, 10);
    expect(tfRes.value.scalePct).toBeCloseTo(300, 10);

    const boxCenterNorm: [number, number] = [
      (boxPx.x + boxPx.w / 2) / frame.w,
      (boxPx.y + boxPx.h / 2) / frame.h,
    ];
    const mappedCenter = applyZoomTransformToPoint(boxCenterNorm, tfRes.value, frame);
    expect(mappedCenter[0]).toBeCloseTo(0.5, 10);
    expect(mappedCenter[1]).toBeCloseTo(0.5, 10);
  });

  it('supports rotated boxes and round-trips through zoomTransformToNormBox', () => {
    const box = buildProportionalBox(0.7, 0.35, 0.4, 22.5);
    const tfRes = normBoxToZoomTransform(box, frame);
    expect(tfRes.ok).toBe(true);
    if (!tfRes.ok) return;

    const mapped = applyZoomTransformToPoint([box.x + box.w / 2, box.y + box.h / 2], tfRes.value, frame);
    expect(mapped[0]).toBeCloseTo(0.5, 10);
    expect(mapped[1]).toBeCloseTo(0.5, 10);
    expect(tfRes.value.rotationDeg).toBeCloseTo(-22.5, 10);

    const back = zoomTransformToNormBox(tfRes.value, frame);
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.value.x).toBeCloseTo(box.x, 9);
      expect(back.value.y).toBeCloseTo(box.y, 9);
      expect(back.value.w).toBeCloseTo(box.w, 9);
      expect(back.value.rotationDeg ?? 0).toBeCloseTo(22.5, 9);
    }
  });

  it('clamps boxes inside frame bounds', () => {
    const clamped = clampZoomBox({ x: 0.9, y: -0.2, w: 0.3, h: 0.3 });
    expect(clamped.x).toBeCloseTo(0.7, 10);
    expect(clamped.y).toBeCloseTo(0, 10);
    expect(clamped.w).toBeCloseTo(0.3, 10);
    expect(clamped.h).toBeCloseTo(0.3, 10);
  });
});

describe('FEATURES §15 Infinity Zoom continuity', () => {
  it('guarantees last-frame scale of clip A equals inverse start scale of clip B within 1e-6', () => {
    const boxes = [
      { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      { x: 0.6, y: 0.1, w: 0.25, h: 0.25, rotationDeg: 15 },
      { x: 0.05, y: 0.4, w: 0.125, h: 0.125, rotationDeg: -10 },
    ];

    for (const direction of ['in', 'out'] as const) {
      for (const box of boxes) {
        const res = computeInfinityPair({ box, direction, transitionFrames: 16 });
        expect(res.ok).toBe(true);
        if (!res.ok) continue;

        const lastA = res.value.clipASamples[res.value.clipASamples.length - 1]!;
        const firstB = res.value.clipBSamples[0]!;
        expect(Math.abs(lastA.scaleFactor - 1 / firstB.scaleFactor)).toBeLessThan(1e-6);
        expect(verifyInfinityContinuity(lastA.scaleFactor, firstB.scaleFactor, 1e-6)).toBe(true);
      }
    }
  });

  it('builds a multi-clip Infinity Zoom chain', () => {
    const chain = computeInfinityChain([
      { clipId: 'c1', portalBox: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 } },
      { clipId: 'c2', portalBox: { x: 0.1, y: 0.5, w: 0.2, h: 0.2 } },
      { clipId: 'c3' },
    ]);
    expect(chain.ok).toBe(true);
    if (!chain.ok) return;
    expect(chain.value.pairs).toHaveLength(2);
    for (const pair of chain.value.pairs) {
      expect(
        verifyInfinityContinuity(pair.plan.clipAEnd.scaleFactor, pair.plan.clipBStart.scaleFactor),
      ).toBe(true);
    }
  });
});

describe('FEATURES §15 Auto SFX picker (table test)', () => {
  const library: SfxCandidate[] = [
    { id: 'in-short', path: '/sfx/whoosh_in_fast.wav', name: 'Whoosh In Fast', durationSec: 0.35, direction: 'in', peakOffsetSec: 0.2 },
    { id: 'in-long', path: '/sfx/whoosh_in_slow.wav', name: 'Whoosh In Slow', durationSec: 1.4, direction: 'in', peakOffsetSec: 0.7 },
    { id: 'out-med', path: '/sfx/zoom_out_med.wav', name: 'Zoom Out Medium', durationSec: 0.6, direction: 'out', peakOffsetSec: 0.3 },
    { id: 'pan-left', path: '/sfx/whip_pan_left.wav', name: 'Whip Pan Left', durationSec: 0.4, tags: ['pan', 'left'], pan: -0.8 },
    { id: 'pan-right', path: '/sfx/whip_pan_right.wav', name: 'Whip Pan Right', durationSec: 0.4, tags: ['pan', 'right'], pan: 0.8 },
  ];

  const cases = [
    {
      label: 'short zoom-in picks short in-whoosh',
      req: { targetDurationSec: 0.35, direction: 'in' as const },
      expectedId: 'in-short',
    },
    {
      label: 'long zoom-in picks long in-whoosh',
      req: { targetDurationSec: 1.35, direction: 'in' as const },
      expectedId: 'in-long',
    },
    {
      label: 'zoom-out picks out-whoosh',
      req: { targetDurationSec: 0.55, direction: 'out' as const },
      expectedId: 'out-med',
    },
    {
      label: 'leftward pan picks pan-left',
      req: { targetDurationSec: 0.4, direction: 'pan' as const, panOffset: -0.9 },
      expectedId: 'pan-left',
    },
    {
      label: 'rightward pan picks pan-right',
      req: { targetDurationSec: 0.4, direction: 'pan' as const, panOffset: 0.9 },
      expectedId: 'pan-right',
    },
  ];

  for (const tc of cases) {
    it(tc.label, () => {
      const res = pickZoomSfx(library, tc.req);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.candidate.id).toBe(tc.expectedId);
      }
    });
  }

  it('respects excludeIds and errors on empty candidate list', () => {
    const res = pickZoomSfx(library, {
      targetDurationSec: 0.35,
      direction: 'in',
      excludeIds: ['in-short'],
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.candidate.id).toBe('in-long');
    }

    expect(pickZoomSfx([], { targetDurationSec: 0.5, direction: 'in' }).ok).toBe(false);
  });
});
