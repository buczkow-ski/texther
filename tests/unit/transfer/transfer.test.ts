// spec: FEATURES §18.1-§18.2, PLAN Phase 11
import { describe, expect, it } from 'vitest';
import {
  buildUndoTransferOps,
  MOTION_MATCH_NAME,
  planMotionToTransform,
  TRANSFORM_MATCH_NAME,
  VECTOR_MOTION_MATCH_NAME,
  type MotionComponentSnapshot,
} from '../../../src/core/transfer/map';

describe('FEATURES §18 Motion to Transform mapping', () => {
  const keyframedMotion: MotionComponentSnapshot = {
    componentMatchName: MOTION_MATCH_NAME,
    position: {
      timeVarying: true,
      value: [0.5, 0.5],
      keys: [
        { ticks: '0', value: [0.2, 0.5], interp: 'linear' },
        { ticks: '254016000000', value: [0.8, 0.5], interp: 'bezier' },
      ],
    },
    scale: {
      timeVarying: true,
      value: 100,
      keys: [
        { ticks: '0', value: 100, interp: 'linear' },
        { ticks: '254016000000', value: 140, interp: 'linear' },
      ],
    },
    scaleWidth: {
      timeVarying: false,
      value: 120,
    },
    uniformScale: {
      timeVarying: false,
      value: false,
    },
    rotation: {
      timeVarying: true,
      value: 0,
      keys: [
        { ticks: '0', value: 0, interp: 'hold' },
        { ticks: '254016000000', value: 90, interp: 'hold' },
      ],
    },
    anchor: {
      timeVarying: false,
      value: [0.25, 0.75],
    },
  };

  it('maps Motion params, keyframes (preserving hold/bezier interp), Shutter Angle 180°, and Motion reset ops', () => {
    const res = planMotionToTransform(keyframedMotion);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const plan = res.value;
    expect(plan.skipped).toBe(false);
    expect(plan.addTransformEffect).toBe(true);
    expect(plan.transformMatchName).toBe(TRANSFORM_MATCH_NAME);
    expect(plan.shutterAngle).toBe(180);

    const rotOp = plan.transformOps.find((o) => o.paramName === 'Rotation');
    expect(rotOp?.op).toBe('setKeys');
    if (rotOp?.op === 'setKeys') {
      expect(rotOp.keys[0]?.interp).toBe('hold');
      expect(rotOp.keys[1]?.interp).toBe('hold');
    }

    const scaleWidthOp = plan.transformOps.find((o) => o.paramName === 'Scale Width');
    expect(scaleWidthOp).toEqual({
      componentMatchName: TRANSFORM_MATCH_NAME,
      paramName: 'Scale Width',
      op: 'setStatic',
      value: 120,
    });

    const useCompShutter = plan.transformOps.find((o) => o.paramName === "Use Composition's Shutter Angle");
    expect(useCompShutter).toEqual({
      componentMatchName: TRANSFORM_MATCH_NAME,
      paramName: "Use Composition's Shutter Angle",
      op: 'setStatic',
      value: false,
    });

    const shutterOp = plan.transformOps.find((o) => o.paramName === 'Shutter Angle');
    expect(shutterOp).toEqual({
      componentMatchName: TRANSFORM_MATCH_NAME,
      paramName: 'Shutter Angle',
      op: 'setStatic',
      value: 180,
    });

    // Motion reset ops clear keys & restore neutral defaults
    expect(plan.motionResetOps.some((o) => o.op === 'clearKeys' && o.paramName === 'Position')).toBe(true);
    expect(
      plan.motionResetOps.some(
        (o) => o.op === 'setStatic' && o.paramName === 'Scale' && o.value === 100,
      ),
    ).toBe(true);

    // Undo restores original keyframed values cleanly
    const undoOps = buildUndoTransferOps(plan.undoSnapshot);
    const undoPos = undoOps.find((o) => o.paramName === 'Position' && o.op === 'setKeys');
    expect(undoPos).toBeDefined();
    if (undoPos?.op === 'setKeys') {
      expect(undoPos.keys).toEqual(keyframedMotion.position.keys);
    }
  });

  it('supports Vector Motion, anchor-only keyframes, keepMotion, and existingTransformPolicy', () => {
    const anchorOnlyVector: MotionComponentSnapshot = {
      componentMatchName: VECTOR_MOTION_MATCH_NAME,
      position: { timeVarying: false, value: [0.5, 0.5] },
      scale: { timeVarying: false, value: 100 },
      uniformScale: { timeVarying: false, value: true },
      rotation: { timeVarying: false, value: 0 },
      anchor: {
        timeVarying: true,
        value: [0.5, 0.5],
        keys: [{ ticks: '0', value: [0.1, 0.1] }],
      },
    };

    const mergePlan = planMotionToTransform(anchorOnlyVector, {
      keepMotion: true,
      hasExistingTransform: true,
      existingTransformPolicy: 'merge',
      shutterAngle: 240,
    });
    expect(mergePlan.ok).toBe(true);
    if (mergePlan.ok) {
      expect(mergePlan.value.skipped).toBe(false);
      expect(mergePlan.value.addTransformEffect).toBe(false);
      expect(mergePlan.value.motionResetOps).toEqual([]);
      expect(mergePlan.value.shutterAngle).toBe(240);
    }

    const skipPlan = planMotionToTransform(anchorOnlyVector, {
      hasExistingTransform: true,
      existingTransformPolicy: 'skip',
    });
    expect(skipPlan.ok).toBe(true);
    if (skipPlan.ok) {
      expect(skipPlan.value.skipped).toBe(true);
    }
  });

  it('skips static Motion when onlyIfKeyframed is true (default) and migrates when false', () => {
    const staticMotion: MotionComponentSnapshot = {
      componentMatchName: MOTION_MATCH_NAME,
      position: { timeVarying: false, value: [0.6, 0.4] },
      scale: { timeVarying: false, value: 150 },
      uniformScale: { timeVarying: false, value: true },
      rotation: { timeVarying: false, value: 15 },
      anchor: { timeVarying: false, value: [0.5, 0.5] },
    };

    const skipped = planMotionToTransform(staticMotion);
    expect(skipped.ok).toBe(true);
    if (skipped.ok) expect(skipped.value.skipped).toBe(true);

    const forced = planMotionToTransform(staticMotion, { onlyIfKeyframed: false });
    expect(forced.ok).toBe(true);
    if (forced.ok) {
      expect(forced.value.skipped).toBe(false);
      expect(forced.value.transformOps.length).toBeGreaterThan(0);
    }
  });
});
