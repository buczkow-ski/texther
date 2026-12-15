// spec: FEATURES §14.2-§14.3, PLAN Phase 11
import { describe, expect, it } from 'vitest';
import {
  mapTrackToCornerPin,
  projectQuadToTargetLayer,
  type CornerPinQuad,
} from '../../../src/core/tracker/cornerpin';
import {
  evaluateMotionAt,
  mediaToSequence,
  mediaToSequenceAtTime,
  sequenceToMedia,
  type KeyframedMotion,
  type MotionState,
} from '../../../src/core/tracker/mapping';
import {
  deserializeSavedTrack,
  serializeSavedTrack,
  validateSavedTrack,
  verifySourceTimeMatch,
  type SavedTrack,
} from '../../../src/core/tracker/saved';
import {
  applyManualCorrection,
  gaussianKernel,
  smoothPoints,
  smoothSeries,
  smoothTrackFrames,
  trimBadTail,
  type TrackFrameData,
} from '../../../src/core/tracker/smoothing';
import { computeStabilizePlan } from '../../../src/core/tracker/stabilize';

describe('FEATURES §14.3 Tracker coordinate mapping', () => {
  const hd = { w: 1920, h: 1080 };
  const identityMotion: MotionState = {
    position: [0.5, 0.5],
    scale: 100,
    uniform: true,
    rotation: 0,
    anchor: [0.5, 0.5],
  };

  it('maps identity motion 1:1 between identical media and sequence', () => {
    const out = mediaToSequence([0.25, 0.75], hd, identityMotion, hd);
    expect(out[0]).toBeCloseTo(0.25, 10);
    expect(out[1]).toBeCloseTo(0.75, 10);
  });

  it('handles hand-computed scale, rotation, anchor offset, and pixel aspect', () => {
    // Media 1000x500 (PAR 1.2 => square 1200x500), Seq 1000x1000 (PAR 1)
    // Anchor at [0.25, 0.5] => (300, 250) sq px
    // Point at [0.75, 0.5] => (900, 250) sq px => delta = (600, 0)
    // Non-uniform scale: scaleW = 50% (sx=0.5), scale = 200% (sy=2.0) => scaled = (300, 0)
    // Rotation +90 deg CW: (300, 0) -> (0, 300)
    // Position [0.4, 0.2] => (400, 200) sq px
    // Final sq px: (400, 500) => seq norm [0.4, 0.5]
    const motion: MotionState = {
      position: [0.4, 0.2],
      scale: 200,
      scaleW: 50,
      uniform: false,
      rotation: 90,
      anchor: [0.25, 0.5],
    };
    const media = { w: 1000, h: 500, pixelAspect: 1.2 };
    const seq = { w: 1000, h: 1000, pixelAspect: 1 };
    const mapped = mediaToSequence([0.75, 0.5], media, motion, seq);
    expect(mapped[0]).toBeCloseTo(0.4, 9);
    expect(mapped[1]).toBeCloseTo(0.5, 9);

    // Exact inverse round-trip
    const inv = sequenceToMedia(mapped, media, motion, seq);
    expect(inv.ok).toBe(true);
    if (inv.ok) {
      expect(inv.value[0]).toBeCloseTo(0.75, 9);
      expect(inv.value[1]).toBeCloseTo(0.5, 9);
    }
  });

  it('interpolates keyframed Motion linearly per frame', () => {
    const kf: KeyframedMotion = {
      fallback: identityMotion,
      position: [
        { timeSec: 0, value: [0.2, 0.5] },
        { timeSec: 2, value: [0.8, 0.5] },
      ],
      scale: [
        { timeSec: 0, value: 100 },
        { timeSec: 2, value: 200 },
      ],
      rotation: [
        { timeSec: 0, value: 0 },
        { timeSec: 2, value: 90 },
      ],
    };
    const mid = evaluateMotionAt(kf, 1);
    expect(mid.position[0]).toBeCloseTo(0.5, 10);
    expect(mid.scale).toBeCloseTo(150, 10);
    expect(mid.rotation).toBeCloseTo(45, 10);

    // Anchor [0.5, 0.5] always maps directly to evaluated position
    const mappedCenter = mediaToSequenceAtTime([0.5, 0.5], 1, hd, kf, hd);
    expect(mappedCenter[0]).toBeCloseTo(0.5, 10);
    expect(mappedCenter[1]).toBeCloseTo(0.5, 10);
  });

  it('rejects inverting a zero-scale transform', () => {
    const res = sequenceToMedia([0.5, 0.5], hd, { ...identityMotion, scale: 0 }, hd);
    expect(res.ok).toBe(false);
  });
});

describe('FEATURES §14.2 Tracker smoothing & manual correction', () => {
  it('builds normalized symmetric Gaussian kernels across windows 1..15', () => {
    expect(gaussianKernel(1)).toEqual([1]);
    for (const w of [1, 3, 5, 7, 11, 15]) {
      const k = gaussianKernel(w);
      const sum = k.reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1, 10);
      expect(k[0]).toBeCloseTo(k[k.length - 1]!, 10);
    }
    // Constant series stays constant
    const constant = smoothSeries([5, 5, 5, 5, 5], 7);
    for (const v of constant) expect(v).toBeCloseTo(5, 10);
  });

  it('reduces high-frequency jitter in point series', () => {
    const jittery: [number, number][] = Array.from({ length: 20 }, (_, i) => [
      0.5 + (i % 2 === 0 ? 0.05 : -0.05),
      0.5,
    ]);
    const smoothed = smoothPoints(jittery, 9);
    const maxDev = Math.max(...smoothed.slice(3, 17).map((p) => Math.abs(p[0] - 0.5)));
    expect(maxDev).toBeLessThan(0.015);
  });

  it('blends manual correction smoothly over ±K neighbours and trims bad tails', () => {
    const pts: [number, number][] = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ];
    const fixed = applyManualCorrection(pts, 2, [1, 0.5], 2);
    expect(fixed[2]![0]).toBeCloseTo(1, 10);
    expect(fixed[1]![0]).toBeGreaterThan(0);
    expect(fixed[1]![0]).toBeLessThan(1);
    expect(fixed[1]![0]).toBeCloseTo(fixed[3]![0], 10);

    const frames: TrackFrameData[] = [
      { frame: 0, timeSec: 0, ok: true, confidence: 0.9, point: [0.5, 0.5] },
      { frame: 1, timeSec: 0.04, ok: true, confidence: 0.8, point: [0.51, 0.5] },
      { frame: 2, timeSec: 0.08, ok: true, confidence: 0.3, point: [0.52, 0.5] },
      { frame: 3, timeSec: 0.12, ok: false, confidence: 0.1 },
    ];
    const trimmed = trimBadTail(frames, 0.5);
    expect(trimmed).toHaveLength(2);

    const smoothedFrames = smoothTrackFrames(frames, 3);
    expect(smoothedFrames[3]?.ok).toBe(false);
  });
});

describe('FEATURES §14.2 Stabilize & auto-zoom', () => {
  const seq = { w: 1920, h: 1080 };

  it('keeps the reference frame at exact identity before auto-zoom and caps zoom at maxZoomPct', () => {
    const frames: TrackFrameData[] = [
      { frame: 0, timeSec: 0, ok: true, confidence: 1, similarity: { tx: 0, ty: 0, rot: 0, scale: 1 } },
      { frame: 1, timeSec: 0.04, ok: true, confidence: 1, similarity: { tx: 0.03, ty: -0.02, rot: 1.5, scale: 1.02 } },
      { frame: 2, timeSec: 0.08, ok: true, confidence: 1, similarity: { tx: -0.04, ty: 0.025, rot: -2.0, scale: 0.98 } },
      { frame: 3, timeSec: 0.12, ok: true, confidence: 1, similarity: { tx: 0.02, ty: 0.01, rot: 0.5, scale: 1.01 } },
    ];

    const res = computeStabilizePlan(frames, seq, {
      referenceFrameIndex: 1,
      smoothWindow: 3,
      maxZoomPct: 115,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const refKey = res.value.keys[1]!;
    expect(refKey.position[0]).toBeCloseTo(0.5, 10);
    expect(refKey.position[1]).toBeCloseTo(0.5, 10);
    expect(refKey.rotation).toBeCloseTo(0, 10);
    expect(refKey.rawScalePct).toBeCloseTo(100, 10);
    expect(res.value.appliedZoomPct).toBeGreaterThanOrEqual(100);
    expect(res.value.appliedZoomPct).toBeLessThanOrEqual(115);

    // Extreme shake triggers clamping at maxZoomPct
    const hugeShake: TrackFrameData[] = [
      { frame: 0, timeSec: 0, ok: true, confidence: 1, similarity: { tx: 0, ty: 0, rot: 0, scale: 1 } },
      { frame: 1, timeSec: 0.04, ok: true, confidence: 1, similarity: { tx: 0.25, ty: 0.2, rot: 15, scale: 1 } },
    ];
    const clampedRes = computeStabilizePlan(hugeShake, seq, { smoothWindow: 1, maxZoomPct: 115 });
    expect(clampedRes.ok).toBe(true);
    if (clampedRes.ok) {
      expect(clampedRes.value.zoomClamped).toBe(true);
      expect(clampedRes.value.appliedZoomPct).toBeCloseTo(115, 9);
      expect(clampedRes.value.requiredZoomPct).toBeGreaterThan(115);
    }
  });
});

describe('FEATURES §14.2 3D Tracker / Corner Pin mapping', () => {
  it('maps projected corners into target layer pixel space within 0.01 px', () => {
    const seq = { w: 1920, h: 1080 };
    const srcMedia = { w: 3840, h: 2160 };
    const tgtMedia = { w: 1280, h: 720 };

    const srcMotion: MotionState = {
      position: [0.52, 0.48],
      scale: 50,
      uniform: true,
      rotation: 12,
      anchor: [0.5, 0.5],
    };
    const tgtMotion: MotionState = {
      position: [0.45, 0.55],
      scale: 120,
      scaleW: 110,
      uniform: false,
      rotation: -18,
      anchor: [0.25, 0.75],
    };

    const quad: CornerPinQuad = {
      ul: [0.2, 0.2],
      ur: [0.7, 0.25],
      ll: [0.18, 0.75],
      lr: [0.72, 0.8],
    };

    const projRes = projectQuadToTargetLayer(quad, srcMedia, srcMotion, tgtMedia, tgtMotion, seq);
    expect(projRes.ok).toBe(true);
    if (!projRes.ok) return;

    // Re-project each computed target corner through targetMotion and verify it matches source corner in sequence px!
    const pairs: [readonly [number, number], readonly [number, number]][] = [
      [quad.ul, projRes.value.targetPixel.ul],
      [quad.ur, projRes.value.targetPixel.ur],
      [quad.ll, projRes.value.targetPixel.ll],
      [quad.lr, projRes.value.targetPixel.lr],
    ];

    for (const [srcCorner, tgtPx] of pairs) {
      const expectedSeq = mediaToSequence(srcCorner, srcMedia, srcMotion, seq);
      const tgtNorm: [number, number] = [tgtPx[0] / tgtMedia.w, tgtPx[1] / tgtMedia.h];
      const actualSeq = mediaToSequence(tgtNorm, tgtMedia, tgtMotion, seq);
      const errPx = Math.hypot(
        (actualSeq[0] - expectedSeq[0]) * seq.w,
        (actualSeq[1] - expectedSeq[1]) * seq.h,
      );
      expect(errPx).toBeLessThan(0.01);
    }

    // Batch frames helper
    const batchRes = mapTrackToCornerPin(
      [{ frame: 0, timeSec: 0, ok: true, confidence: 0.99, quad: [quad.ul, quad.ur, quad.ll, quad.lr] }],
      srcMedia,
      srcMotion,
      tgtMedia,
      tgtMotion,
      seq,
    );
    expect(batchRes.ok).toBe(true);
    if (batchRes.ok) {
      expect(batchRes.value).toHaveLength(1);
    }
  });
});

describe('FEATURES §14.2 SavedTrack serialization & validation', () => {
  const validTrack: SavedTrack = {
    version: 1,
    id: 'trk_abc123',
    name: 'Billboard planar',
    mode: 'planar',
    mediaPath: 'C:/footage/shot01.mp4',
    srcRange: { startSec: 2.0, endSec: 5.0 },
    fps: 25,
    frameSize: { w: 1920, h: 1080 },
    result: {
      fps: 25,
      frames: [
        {
          frame: 0,
          timeSec: 2.0,
          ok: true,
          confidence: 0.98,
          quad: [
            [0.1, 0.1],
            [0.9, 0.1],
            [0.1, 0.9],
            [0.9, 0.9],
          ],
        },
      ],
    },
    createdAt: '2026-12-02T00:00:00.000Z',
  };

  it('round-trips valid SavedTrack JSON and verifies source range overlap', () => {
    const json = serializeSavedTrack(validTrack);
    const parsed = deserializeSavedTrack(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toEqual(validTrack);
    }

    const match = verifySourceTimeMatch(validTrack, 1.5, 6.0);
    expect(match.matches).toBe(true);
    expect(match.overlapSec).toBeCloseTo(3.0, 9);

    const noMatch = verifySourceTimeMatch(validTrack, 10.0, 15.0);
    expect(noMatch.matches).toBe(false);
    expect(noMatch.overlapSec).toBe(0);
  });

  it('rejects malformed SavedTrack payloads', () => {
    expect(validateSavedTrack(null).ok).toBe(false);
    expect(validateSavedTrack({ ...validTrack, version: 2 }).ok).toBe(false);
    expect(validateSavedTrack({ ...validTrack, mode: 'unknown' }).ok).toBe(false);
    expect(validateSavedTrack({ ...validTrack, srcRange: { startSec: 5, endSec: 2 } }).ok).toBe(false);
    expect(deserializeSavedTrack('{not json').ok).toBe(false);
  });
});
