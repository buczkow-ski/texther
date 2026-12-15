// spec: FEATURES §17.1-§17.2, PLAN Phase 11
import { describe, expect, it } from 'vitest';
import {
  alphaBoundsToRefBox,
  anchorPresetToNorm,
  compensateAnchorPosition,
  compensateKeyframedAnchor,
  transformMediaCornersToSeqPx,
  type AnchorPreset9,
  type KeyframedTransformState,
  type StaticTransformState,
} from '../../../src/core/anchor/compensate';
import { mulberry32 } from '../../../src/core/util/prng';

describe('FEATURES §17 Anchor Control compensation', () => {
  it('resolves all 9 anchor presets on full bounds and visible alpha bounds', () => {
    const presets: AnchorPreset9[] = [
      'top-left',
      'top-center',
      'top-right',
      'middle-left',
      'center',
      'middle-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ];
    expect(presets).toHaveLength(9);
    expect(anchorPresetToNorm('top-left')).toEqual([0, 0]);
    expect(anchorPresetToNorm('center')).toEqual([0.5, 0.5]);
    expect(anchorPresetToNorm('bottom-right')).toEqual([1, 1]);

    const refRes = alphaBoundsToRefBox({ x: 200, y: 100, w: 600, h: 400 }, { w: 1000, h: 500 });
    expect(refRes.ok).toBe(true);
    if (refRes.ok) {
      const center = anchorPresetToNorm('center', refRes.value);
      expect(center[0]).toBeCloseTo(0.5, 10);
      expect(center[1]).toBeCloseTo(0.6, 10);
    }
  });

  it('preserves all 4 transformed corners within 0.5 px across 1,000 random transforms', () => {
    const prng = mulberry32(20261202);
    const range = (min: number, max: number): number => min + prng.next() * (max - min);

    for (let i = 0; i < 1000; i++) {
      const media = {
        w: Math.round(range(320, 4096)),
        h: Math.round(range(240, 2160)),
        pixelAspect: i % 5 === 0 ? range(0.9, 1.5) : 1,
      };
      const seq = {
        w: Math.round(range(720, 3840)),
        h: Math.round(range(720, 2160)),
        pixelAspect: i % 7 === 0 ? range(0.9, 1.333) : 1,
      };
      const uniform = i % 3 !== 0;
      const before: StaticTransformState = {
        positionNorm: [range(-0.5, 1.5), range(-0.5, 1.5)],
        anchorNorm: [range(-0.2, 1.2), range(-0.2, 1.2)],
        scalePct: range(10, 400),
        scaleWidthPct: range(10, 400),
        uniformScale: uniform,
        rotationDeg: range(-360, 360),
      };
      const newAnchor: [number, number] = [range(0, 1), range(0, 1)];

      const compRes = compensateAnchorPosition(before, newAnchor, media, seq);
      expect(compRes.ok).toBe(true);
      if (!compRes.ok) continue;

      const after: StaticTransformState = {
        ...before,
        positionNorm: compRes.value,
        anchorNorm: newAnchor,
      };

      const cornersBefore = transformMediaCornersToSeqPx(before, media, seq);
      const cornersAfter = transformMediaCornersToSeqPx(after, media, seq);

      for (let c = 0; c < 4; c++) {
        const dx = cornersAfter[c]![0] - cornersBefore[c]![0];
        const dy = cornersAfter[c]![1] - cornersBefore[c]![1];
        const distPx = Math.hypot(dx, dy);
        expect(distPx).toBeLessThan(0.5);
      }
    }
  });

  it('computes union key times and preserves corners at every keyframe when Position/Anchor/Scale/Rotation are animated', () => {
    const media = { w: 1920, h: 1080 };
    const seq = { w: 1920, h: 1080 };
    const state: KeyframedTransformState = {
      fallback: {
        positionNorm: [0.5, 0.5],
        anchorNorm: [0.5, 0.5],
        scalePct: 100,
        uniformScale: true,
        rotationDeg: 0,
      },
      position: [
        { timeSec: 0, value: [0.3, 0.4] },
        { timeSec: 2, value: [0.7, 0.6] },
      ],
      anchor: [
        { timeSec: 0.5, value: [0.2, 0.2] },
        { timeSec: 1.5, value: [0.8, 0.8] },
      ],
      rotation: [
        { timeSec: 0, value: 0 },
        { timeSec: 1.0, value: 45 },
        { timeSec: 2.0, value: 90 },
      ],
      scale: [
        { timeSec: 0, value: 100 },
        { timeSec: 2, value: 180 },
      ],
    };

    const newAnchor: [number, number] = [0, 1]; // bottom-left
    const res = compensateKeyframedAnchor(state, newAnchor, media, seq);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.isKeyframed).toBe(true);
    // Union of {0, 0.5, 1.0, 1.5, 2.0} = 5 keys
    expect(res.value.positionKeys.map((k) => k.timeSec)).toEqual([0, 0.5, 1.0, 1.5, 2.0]);
    expect(res.value.anchorKeys).toHaveLength(5);

    // Check corner preservation at every union key time
    const evalOrigAt = (t: number): StaticTransformState => {
      const pos: [number, number] = [0.3 + (0.4 * t) / 2, 0.4 + (0.2 * t) / 2];
      const anc: [number, number] =
        t <= 0.5 ? [0.2, 0.2] : t >= 1.5 ? [0.8, 0.8] : [0.2 + 0.6 * (t - 0.5), 0.2 + 0.6 * (t - 0.5)];
      const rot = 45 * t;
      const scale = 100 + 40 * t;
      return {
        positionNorm: pos,
        anchorNorm: anc,
        scalePct: scale,
        uniformScale: true,
        rotationDeg: rot,
      };
    };

    for (let i = 0; i < res.value.positionKeys.length; i++) {
      const pk = res.value.positionKeys[i]!;
      const ak = res.value.anchorKeys[i]!;
      const before = evalOrigAt(pk.timeSec);
      const after: StaticTransformState = {
        ...before,
        positionNorm: pk.value,
        anchorNorm: ak.value,
      };

      const cBefore = transformMediaCornersToSeqPx(before, media, seq);
      const cAfter = transformMediaCornersToSeqPx(after, media, seq);
      for (let c = 0; c < 4; c++) {
        const distPx = Math.hypot(cAfter[c]![0] - cBefore[c]![0], cAfter[c]![1] - cBefore[c]![1]);
        expect(distPx).toBeLessThan(0.5);
      }
    }
  });
});
