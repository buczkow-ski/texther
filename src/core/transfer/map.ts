// spec: FEATURES §18.1-§18.2, PLAN Phase 11
import { type InterpType } from '../premiere/interp';
import { err, ok, type Result } from '../util/result';

export const MOTION_MATCH_NAME = 'AE.ADBE Motion';
export const VECTOR_MOTION_MATCH_NAME = 'AE.ADBE Vector Motion';
export const TRANSFORM_MATCH_NAME = 'AE.ADBE Geometry2';

export type MotionSourceMatchName = typeof MOTION_MATCH_NAME | typeof VECTOR_MOTION_MATCH_NAME;

export type TransferParamValue = number | boolean | readonly [number, number];

export interface TransferKeyframe<T extends TransferParamValue = TransferParamValue> {
  readonly ticks: string;
  readonly value: T;
  readonly interp?: InterpType;
}

export interface TransferParamData<T extends TransferParamValue = TransferParamValue> {
  readonly timeVarying: boolean;
  readonly value: T;
  readonly keys?: readonly TransferKeyframe<T>[];
}

export interface MotionComponentSnapshot {
  readonly componentMatchName: MotionSourceMatchName;
  readonly position: TransferParamData<readonly [number, number]>;
  readonly scale: TransferParamData<number>;
  readonly scaleWidth?: TransferParamData<number>;
  readonly uniformScale: TransferParamData<boolean>;
  readonly rotation: TransferParamData<number>;
  readonly anchor: TransferParamData<readonly [number, number]>;
  readonly antiFlicker?: TransferParamData<number>;
}

export type ExistingTransformPolicy = 'add' | 'merge' | 'skip';

export interface TransferOptions {
  readonly shutterAngle?: number;
  readonly onlyIfKeyframed?: boolean;
  readonly keepMotion?: boolean;
  readonly existingTransformPolicy?: ExistingTransformPolicy;
  readonly hasExistingTransform?: boolean;
}

export type TransferParamOp =
  | {
      readonly componentMatchName: string;
      readonly paramName: string;
      readonly op: 'setStatic';
      readonly value: TransferParamValue;
    }
  | {
      readonly componentMatchName: string;
      readonly paramName: string;
      readonly op: 'setKeys';
      readonly keys: readonly TransferKeyframe[];
    }
  | {
      readonly componentMatchName: string;
      readonly paramName: string;
      readonly op: 'clearKeys';
    };

export interface TransferUndoSnapshot {
  readonly sourceMatchName: MotionSourceMatchName;
  readonly originalMotion: MotionComponentSnapshot;
  readonly addedTransformEffect: boolean;
}

export interface TransferPlan {
  readonly skipped: boolean;
  readonly skipReason?: string;
  readonly addTransformEffect: boolean;
  readonly transformMatchName: typeof TRANSFORM_MATCH_NAME;
  readonly shutterAngle: number;
  readonly transformOps: readonly TransferParamOp[];
  readonly motionResetOps: readonly TransferParamOp[];
  readonly undoSnapshot: TransferUndoSnapshot;
}

export function hasMotionKeyframes(motion: MotionComponentSnapshot): boolean {
  const params: readonly (TransferParamData | undefined)[] = [
    motion.position,
    motion.scale,
    motion.scaleWidth,
    motion.uniformScale,
    motion.rotation,
    motion.anchor,
  ];
  return params.some((p) => p !== undefined && p.timeVarying && (p.keys?.length ?? 0) > 0);
}

function buildCopyOps(
  targetMatchName: string,
  targetParamName: string,
  param: TransferParamData,
): TransferParamOp[] {
  if (param.timeVarying && param.keys && param.keys.length > 0) {
    return [
      {
        componentMatchName: targetMatchName,
        paramName: targetParamName,
        op: 'setKeys',
        keys: param.keys.map((k) => ({
          ticks: k.ticks,
          value: Array.isArray(k.value) ? ([k.value[0], k.value[1]] as readonly [number, number]) : k.value,
          ...(k.interp !== undefined ? { interp: k.interp } : {}),
        })),
      },
    ];
  }
  return [
    {
      componentMatchName: targetMatchName,
      paramName: targetParamName,
      op: 'setStatic',
      value: Array.isArray(param.value)
        ? ([param.value[0], param.value[1]] as readonly [number, number])
        : param.value,
    },
  ];
}

function buildMotionResetOps(sourceMatchName: MotionSourceMatchName): TransferParamOp[] {
  const defaults: readonly { readonly paramName: string; readonly value: TransferParamValue }[] = [
    { paramName: 'Position', value: [0.5, 0.5] },
    { paramName: 'Uniform Scale', value: true },
    { paramName: 'Scale', value: 100 },
    { paramName: 'Scale Width', value: 100 },
    { paramName: 'Rotation', value: 0 },
    { paramName: 'Anchor Point', value: [0.5, 0.5] },
  ];

  const ops: TransferParamOp[] = [];
  for (const item of defaults) {
    ops.push({ componentMatchName: sourceMatchName, paramName: item.paramName, op: 'clearKeys' });
    ops.push({
      componentMatchName: sourceMatchName,
      paramName: item.paramName,
      op: 'setStatic',
      value: item.value,
    });
  }
  return ops;
}

/**
 * Plans migrating Premiere Motion / Vector Motion parameters & keyframes into a Transform
 * (`AE.ADBE Geometry2`) effect with Shutter Angle (default 180°) and optional Motion reset.
 */
export function planMotionToTransform(
  motion: MotionComponentSnapshot,
  opts: TransferOptions = {},
): Result<TransferPlan, string> {
  if (
    motion.componentMatchName !== MOTION_MATCH_NAME &&
    motion.componentMatchName !== VECTOR_MOTION_MATCH_NAME
  ) {
    return err(`Unsupported source component: ${String(motion.componentMatchName)}`);
  }

  const rawShutter = opts.shutterAngle ?? 180;
  if (!Number.isFinite(rawShutter)) {
    return err('shutterAngle must be a finite number');
  }
  const shutterAngle = Math.min(360, Math.max(0, rawShutter));
  const onlyIfKeyframed = opts.onlyIfKeyframed ?? true;
  const keepMotion = opts.keepMotion ?? false;
  const existingPolicy = opts.existingTransformPolicy ?? 'add';
  const hasExisting = opts.hasExistingTransform ?? false;

  const undoSnapshot: TransferUndoSnapshot = {
    sourceMatchName: motion.componentMatchName,
    originalMotion: motion,
    addedTransformEffect: false,
  };

  if (onlyIfKeyframed && !hasMotionKeyframes(motion)) {
    return ok({
      skipped: true,
      skipReason: 'No Motion keyframes present',
      addTransformEffect: false,
      transformMatchName: TRANSFORM_MATCH_NAME,
      shutterAngle,
      transformOps: [],
      motionResetOps: [],
      undoSnapshot,
    });
  }

  if (hasExisting && existingPolicy === 'skip') {
    return ok({
      skipped: true,
      skipReason: 'Clip already has a Transform effect',
      addTransformEffect: false,
      transformMatchName: TRANSFORM_MATCH_NAME,
      shutterAngle,
      transformOps: [],
      motionResetOps: [],
      undoSnapshot,
    });
  }

  const addTransformEffect = !hasExisting || existingPolicy === 'add';
  const transformOps: TransferParamOp[] = [];

  // Position & Anchor Point
  transformOps.push(...buildCopyOps(TRANSFORM_MATCH_NAME, 'Position', motion.position));
  transformOps.push(...buildCopyOps(TRANSFORM_MATCH_NAME, 'Anchor Point', motion.anchor));

  // Uniform Scale + Scale Height / Scale Width
  const isUniformStatic = !motion.uniformScale.timeVarying && motion.uniformScale.value === true;
  transformOps.push(...buildCopyOps(TRANSFORM_MATCH_NAME, 'Uniform Scale', motion.uniformScale));
  transformOps.push(...buildCopyOps(TRANSFORM_MATCH_NAME, 'Scale Height', motion.scale));

  if (!isUniformStatic && motion.scaleWidth !== undefined) {
    transformOps.push(...buildCopyOps(TRANSFORM_MATCH_NAME, 'Scale Width', motion.scaleWidth));
  }

  // Rotation
  transformOps.push(...buildCopyOps(TRANSFORM_MATCH_NAME, 'Rotation', motion.rotation));

  // Motion blur shutter settings (FEATURES §18.1 step 4)
  transformOps.push(
    {
      componentMatchName: TRANSFORM_MATCH_NAME,
      paramName: "Use Composition's Shutter Angle",
      op: 'setStatic',
      value: false,
    },
    {
      componentMatchName: TRANSFORM_MATCH_NAME,
      paramName: 'Shutter Angle',
      op: 'setStatic',
      value: shutterAngle,
    },
  );

  const motionResetOps = keepMotion ? [] : buildMotionResetOps(motion.componentMatchName);

  return ok({
    skipped: false,
    addTransformEffect,
    transformMatchName: TRANSFORM_MATCH_NAME,
    shutterAngle,
    transformOps,
    motionResetOps,
    undoSnapshot: {
      sourceMatchName: motion.componentMatchName,
      originalMotion: motion,
      addedTransformEffect: addTransformEffect,
    },
  });
}

/**
 * Generates exact restore operations to undo a Motion -> Transform migration.
 */
export function buildUndoTransferOps(snapshot: TransferUndoSnapshot): TransferParamOp[] {
  const m = snapshot.originalMotion;
  const target = snapshot.sourceMatchName;
  const ops: TransferParamOp[] = [];

  const restoreOne = (paramName: string, data: TransferParamData): void => {
    ops.push({ componentMatchName: target, paramName, op: 'clearKeys' });
    ops.push(...buildCopyOps(target, paramName, data));
  };

  restoreOne('Position', m.position);
  restoreOne('Uniform Scale', m.uniformScale);
  restoreOne('Scale', m.scale);
  if (m.scaleWidth !== undefined) {
    restoreOne('Scale Width', m.scaleWidth);
  }
  restoreOne('Rotation', m.rotation);
  restoreOne('Anchor Point', m.anchor);

  return ops;
}
