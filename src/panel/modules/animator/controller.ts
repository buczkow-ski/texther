// spec: FEATURES §15-§18 (Animator controller: Ease Keyframes, Speed Ramping, Anchor Control, Motion->Transform)
import {
  type ComponentInfo,
  type KeyframeWire,
  type ParamInfo,
  type ParamRef,
  type ParamValue,
  type ParamWriteOp,
} from '../../../bridge/host-types';
import {
  anchorPresetToNorm,
  compensateKeyframedAnchor,
  type AnchorFrameSize,
  type AnchorKeyframe,
} from '../../../core/anchor/compensate';
import { bakeSegments, type BakeSegmentOptions, type BakeValue } from '../../../core/animation/bake';
import { type AnimatorTab, type ToolId } from '../../../core/model/ids';
import { findComponentByEffect, findLocalizedParam } from '../../../core/premiere/effect-names';
import { speedProfileToRemapKeys } from '../../../core/ramp/compute';
import { buildRampProfile } from '../../../core/ramp/presets';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import {
  MOTION_MATCH_NAME,
  planMotionToTransform,
  TRANSFORM_MATCH_NAME,
  VECTOR_MOTION_MATCH_NAME,
  type MotionComponentSnapshot,
  type MotionSourceMatchName,
  type TransferKeyframe,
  type TransferParamData,
  type TransferParamOp,
  type TransferParamValue,
} from '../../../core/transfer/map';
import { type ToolContext } from '../types';
import {
  createInitialAnimatorState,
  reduceAnimatorState,
  type AnimatorAction,
  type AnimatorState,
} from './state';

export interface AnimatorController {
  getState(): AnimatorState;
  dispatch(action: AnimatorAction): void;
  subscribe(fn: () => void): () => void;
  applyEase(): Promise<number>;
  applyRamp(): Promise<number>;
  applyAnchor(): Promise<number>;
  applyTransfer(): Promise<number>;
}

function toPointTuple(val: ParamValue | undefined, fallback: readonly [number, number]): readonly [number, number] {
  if (Array.isArray(val) && val.length >= 2) {
    const x = Number(val[0]);
    const y = Number(val[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  return fallback;
}

function toScalar(val: ParamValue | undefined, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return fallback;
}

function toBool(val: ParamValue | undefined, fallback: boolean): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  return fallback;
}

function extractPointKeys(
  param: ParamInfo | undefined,
  fallback: readonly [number, number],
): TransferKeyframe<readonly [number, number]>[] | undefined {
  if (!param?.timeVarying || !param.keys || param.keys.length === 0) return undefined;
  return param.keys.map((k) => ({
    ticks: k.ticks,
    value: toPointTuple(k.value, fallback),
    ...(k.interp !== undefined ? { interp: k.interp } : {}),
  }));
}

function extractScalarKeys(
  param: ParamInfo | undefined,
  fallback: number,
): TransferKeyframe<number>[] | undefined {
  if (!param?.timeVarying || !param.keys || param.keys.length === 0) return undefined;
  return param.keys.map((k) => ({
    ticks: k.ticks,
    value: toScalar(k.value, fallback),
    ...(k.interp !== undefined ? { interp: k.interp } : {}),
  }));
}

function extractBoolKeys(
  param: ParamInfo | undefined,
  fallback: boolean,
): TransferKeyframe<boolean>[] | undefined {
  if (!param?.timeVarying || !param.keys || param.keys.length === 0) return undefined;
  return param.keys.map((k) => ({
    ticks: k.ticks,
    value: toBool(k.value, fallback),
    ...(k.interp !== undefined ? { interp: k.interp } : {}),
  }));
}

function toAnchorPointKeys(
  param: ParamInfo | undefined,
  fallback: readonly [number, number],
  tickLookup: Map<number, string>,
): AnchorKeyframe<readonly [number, number]>[] | undefined {
  if (!param?.timeVarying || !param.keys || param.keys.length === 0) return undefined;
  return param.keys.map((k) => {
    const timeSec = ticksToSeconds(BigInt(k.ticks));
    tickLookup.set(timeSec, k.ticks);
    return { timeSec, value: toPointTuple(k.value, fallback) };
  });
}

function toAnchorScalarKeys(
  param: ParamInfo | undefined,
  fallback: number,
  tickLookup: Map<number, string>,
): AnchorKeyframe<number>[] | undefined {
  if (!param?.timeVarying || !param.keys || param.keys.length === 0) return undefined;
  return param.keys.map((k) => {
    const timeSec = ticksToSeconds(BigInt(k.ticks));
    tickLookup.set(timeSec, k.ticks);
    return { timeSec, value: toScalar(k.value, fallback) };
  });
}

function toWireValue(val: TransferParamValue): ParamValue {
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  return [val[0], val[1]];
}

function resolveTransferParam(comp: ComponentInfo, paramName: string): ParamInfo | undefined {
  const direct = findLocalizedParam(comp, paramName);
  if (direct) return direct;

  const norm = paramName.trim().toLowerCase();
  // Mock DOM & some Premiere builds omit the possessive "'s" on "Use Composition's Shutter Angle"
  if (norm.includes('use composition') && norm.includes('shutter')) {
    return comp.params.find((p) => {
      const pn = p.displayName.trim().toLowerCase();
      return (
        pn === 'use composition shutter angle' ||
        (pn.includes('shutter') && (pn.includes('composition') || pn.includes('use'))) ||
        (pn.includes('migawk') && pn.includes('kompozycj'))
      );
    });
  }

  if (norm === 'scale height') {
    return findLocalizedParam(comp, 'Scale');
  }

  return undefined;
}

function findMotionComponent(
  components: readonly ComponentInfo[] | undefined,
): { comp: ComponentInfo; matchName: MotionSourceMatchName } | null {
  const motion = findComponentByEffect(components, MOTION_MATCH_NAME);
  if (motion) return { comp: motion, matchName: MOTION_MATCH_NAME };
  const vec = findComponentByEffect(components, VECTOR_MOTION_MATCH_NAME);
  if (vec) return { comp: vec, matchName: VECTOR_MOTION_MATCH_NAME };
  return null;
}

function findLastTransformComponent(components: readonly ComponentInfo[] | undefined): ComponentInfo | undefined {
  if (!components || components.length === 0) return undefined;
  const matches = components.filter((c) => findComponentByEffect([c], TRANSFORM_MATCH_NAME) !== undefined);
  return matches.length > 0 ? matches[matches.length - 1] : undefined;
}

export function createAnimatorController(
  ctx: ToolContext,
  initialSubtab: AnimatorTab = 'ease',
): AnimatorController {
  let state = createInitialAnimatorState(initialSubtab);
  let running = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: AnimatorAction): void => {
    state = reduceAnimatorState(state, action);
    notify();
  };

  const withBusyLock = async <T>(
    label: string,
    owner: ToolId,
    fallbackValue: T,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (running) return fallbackValue;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        label,
        async (signal) => work(signal),
        { cancellable: true, owner },
      );
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  const resolveSourceSize = async (
    mediaPath: string | null,
    seqSize: AnchorFrameSize,
    probeCache: Map<string, AnchorFrameSize>,
  ): Promise<AnchorFrameSize> => {
    if (!mediaPath) return seqSize;
    const cached = probeCache.get(mediaPath);
    if (cached) return cached;
    if (ctx.helper.status().state !== 'ready') return seqSize;
    try {
      const info = await ctx.helper.probe(mediaPath);
      if (info.width !== undefined && info.height !== undefined && info.width > 0 && info.height > 0) {
        const size: AnchorFrameSize = { w: info.width, h: info.height, pixelAspect: 1 };
        probeCache.set(mediaPath, size);
        return size;
      }
    } catch {
      // Fall back to sequence size when helper probe is unavailable for this media
    }
    return seqSize;
  };

  const applyEase = async (): Promise<number> => {
    return withBusyLock(ctx.i18n.t('animator.applyEase'), 'ease-keyframes', 0, async (signal) => {
      const active = await ctx.host.call('sequence.active');
      if (!active) {
        ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
        return 0;
      }
      const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId, components: true });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const clips = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
      let applied = 0;

      for (const clip of clips) {
        if (signal.aborted) break;
        const ops: ParamWriteOp[] = [];
        for (const comp of clip.components ?? []) {
          for (const param of comp.params) {
            if (!param.keys || param.keys.length < 2) continue;
            const segs: BakeSegmentOptions[] = [];
            for (let i = 0; i < param.keys.length - 1; i++) {
              const a = param.keys[i]!;
              const b = param.keys[i + 1]!;
              if (
                (typeof a.value === 'number' && typeof b.value === 'number') ||
                (Array.isArray(a.value) && Array.isArray(b.value))
              ) {
                segs.push({
                  t0Ticks: BigInt(a.ticks),
                  t1Ticks: BigInt(b.ticks),
                  v0: a.value as BakeValue,
                  v1: b.value as BakeValue,
                  curve: state.curve,
                  frameRate: fr,
                  density: state.density,
                });
              }
            }
            if (segs.length === 0) continue;
            const baked = bakeSegments(segs);
            ops.push({
              op: 'setKeys',
              param: {
                ...clip.ref,
                componentIndex: comp.index,
                matchName: comp.matchName,
                paramIndex: param.index,
                displayName: param.displayName,
              },
              keys: baked.keys.map((k) => ({ ticks: k.ticks.toString(), value: k.value, interp: 'linear' })),
            });
          }
        }
        if (ops.length > 0) {
          await ctx.host.call('param.write', { ops });
          applied++;
        }
      }
      ctx.toast.success(ctx.i18n.t('animator.applyEase'), `${applied}`);
      return applied;
    });
  };

  const applyRamp = async (): Promise<number> => {
    return withBusyLock(ctx.i18n.t('animator.applyRamp'), 'speed-ramping', 0, async (signal) => {
      const active = await ctx.host.call('sequence.active');
      if (!active) {
        ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
        return 0;
      }
      const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const clips = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
      let count = 0;
      for (const clip of clips) {
        if (signal.aborted) break;
        const startSec = ticksToSeconds(BigInt(clip.startTicks));
        const endSec = ticksToSeconds(BigInt(clip.endTicks));
        const srcInSec = ticksToSeconds(BigInt(clip.inTicks));
        const srcOutSec = ticksToSeconds(BigInt(clip.outTicks));
        const profile = buildRampProfile(state.rampPreset, {
          anchorSec: (startSec + endSec) / 2,
          durationScale: 1,
          intensity: state.rampIntensity,
        });
        const res = speedProfileToRemapKeys(
          profile,
          { startSec, endSec, srcInSec },
          fr,
          Math.max(1, srcOutSec - srcInSec),
        );
        await ctx.host.call('timeRemap.write', {
          clip: clip.ref,
          keys: res.keys.map((k) => ({
            ticks: k.ticks,
            sourceSec: k.sourceSec,
          })),
        });
        count++;
      }
      ctx.toast.success(ctx.i18n.t('animator.applyRamp'), `${count}`);
      return count;
    });
  };

  const applyAnchor = async (): Promise<number> => {
    return withBusyLock(ctx.i18n.t('animator.applyAnchor'), 'anchor-control', 0, async (signal) => {
      const active = await ctx.host.call('sequence.active');
      if (!active) {
        ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
        return 0;
      }
      const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId, components: true });
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const clips = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
      const newAnchorNorm = anchorPresetToNorm(state.anchorPreset);
      const seqSize: AnchorFrameSize = {
        w: snap.sequence.width,
        h: snap.sequence.height,
        pixelAspect: snap.sequence.pixelAspect || 1,
      };
      const probeCache = new Map<string, AnchorFrameSize>();
      let count = 0;

      for (const clip of clips) {
        if (signal.aborted) break;
        const foundMotion = findMotionComponent(clip.components);
        if (!foundMotion) continue;
        const motion = foundMotion.comp;

        const posParam = findLocalizedParam(motion, 'Position');
        const ancParam = findLocalizedParam(motion, 'Anchor Point');
        const scaleParam = findLocalizedParam(motion, 'Scale');
        const scaleWParam = findLocalizedParam(motion, 'Scale Width');
        const uniformParam = findLocalizedParam(motion, 'Uniform Scale');
        const rotParam = findLocalizedParam(motion, 'Rotation');
        if (!posParam || !ancParam) continue;

        const curPos = toPointTuple(posParam.value, [0.5, 0.5]);
        const curAnc = toPointTuple(ancParam.value, [0.5, 0.5]);
        const scalePct = toScalar(scaleParam?.value, 100);
        const scaleWidthPct = scaleWParam ? toScalar(scaleWParam.value, scalePct) : scalePct;
        const uniformScale = uniformParam ? toBool(uniformParam.value, true) : true;
        const rotDeg = toScalar(rotParam?.value, 0);

        const sourceSize = await resolveSourceSize(clip.mediaPath, seqSize, probeCache);
        const tickLookup = new Map<number, string>();
        const posKeys = toAnchorPointKeys(posParam, curPos, tickLookup);
        const ancKeys = toAnchorPointKeys(ancParam, curAnc, tickLookup);
        const scaleKeys = toAnchorScalarKeys(scaleParam, scalePct, tickLookup);
        const scaleWKeys = toAnchorScalarKeys(scaleWParam, scaleWidthPct, tickLookup);
        const rotKeys = toAnchorScalarKeys(rotParam, rotDeg, tickLookup);

        const compRes = compensateKeyframedAnchor(
          {
            ...(posKeys ? { position: posKeys } : {}),
            ...(ancKeys ? { anchor: ancKeys } : {}),
            ...(scaleKeys ? { scale: scaleKeys } : {}),
            ...(scaleWKeys ? { scaleWidth: scaleWKeys } : {}),
            ...(rotKeys ? { rotation: rotKeys } : {}),
            fallback: {
              positionNorm: curPos,
              anchorNorm: curAnc,
              scalePct,
              scaleWidthPct,
              uniformScale,
              rotationDeg: rotDeg,
            },
          },
          newAnchorNorm,
          sourceSize,
          seqSize,
        );
        if (!compRes.ok) continue;

        const ancRef: ParamRef = {
          ...clip.ref,
          componentIndex: motion.index,
          matchName: motion.matchName,
          paramIndex: ancParam.index,
          displayName: ancParam.displayName,
        };
        const posRef: ParamRef = {
          ...clip.ref,
          componentIndex: motion.index,
          matchName: motion.matchName,
          paramIndex: posParam.index,
          displayName: posParam.displayName,
        };

        const resolveTicks = (timeSec: number): string => {
          const exact = tickLookup.get(timeSec);
          if (exact !== undefined) return exact;
          return secondsToTicks(timeSec, fr, 'nearest').toString();
        };

        const ops: ParamWriteOp[] = [];
        if (compRes.value.isKeyframed) {
          if (ancParam.timeVarying && (ancParam.keys?.length ?? 0) > 0) {
            ops.push({
              op: 'setKeys',
              param: ancRef,
              keys: compRes.value.anchorKeys.map((k) => ({
                ticks: resolveTicks(k.timeSec),
                value: [k.value[0], k.value[1]],
                interp: 'linear',
              })),
            });
          } else {
            ops.push({
              op: 'setStatic',
              param: ancRef,
              value: [newAnchorNorm[0], newAnchorNorm[1]],
            });
          }
          ops.push({
            op: 'setKeys',
            param: posRef,
            keys: compRes.value.positionKeys.map((k) => ({
              ticks: resolveTicks(k.timeSec),
              value: [k.value[0], k.value[1]],
              interp: 'linear',
            })),
          });
        } else {
          const staticAnc = compRes.value.staticAnchorNorm ?? newAnchorNorm;
          const staticPos = compRes.value.staticPositionNorm ?? curPos;
          ops.push(
            { op: 'setStatic', param: ancRef, value: [staticAnc[0], staticAnc[1]] },
            { op: 'setStatic', param: posRef, value: [staticPos[0], staticPos[1]] },
          );
        }

        await ctx.host.call('param.write', { ops });
        count++;
      }
      ctx.toast.success(ctx.i18n.t('animator.applyAnchor'), `${count}`);
      return count;
    });
  };

  const applyTransfer = async (): Promise<number> => {
    return withBusyLock(ctx.i18n.t('animator.applyTransfer'), 'motion-to-transform', 0, async (signal) => {
      const active = await ctx.host.call('sequence.active');
      if (!active) {
        ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
        return 0;
      }
      const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId, components: true });
      const clips = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
      let count = 0;

      for (const clip of clips) {
        if (signal.aborted) break;
        const foundMotion = findMotionComponent(clip.components);
        if (!foundMotion) continue;
        const motion = foundMotion.comp;

        const pos = findLocalizedParam(motion, 'Position');
        const scale = findLocalizedParam(motion, 'Scale');
        const scaleWidth = findLocalizedParam(motion, 'Scale Width');
        const uniformScale = findLocalizedParam(motion, 'Uniform Scale');
        const rot = findLocalizedParam(motion, 'Rotation');
        const anc = findLocalizedParam(motion, 'Anchor Point');

        const posVal = toPointTuple(pos?.value, [0.5, 0.5]);
        const ancVal = toPointTuple(anc?.value, [0.5, 0.5]);
        const scaleVal = toScalar(scale?.value, 100);
        const scaleWVal = toScalar(scaleWidth?.value, scaleVal);
        const uniformVal = toBool(uniformScale?.value, true);
        const rotVal = toScalar(rot?.value, 0);

        const posKeys = extractPointKeys(pos, posVal);
        const ancKeys = extractPointKeys(anc, ancVal);
        const scaleKeys = extractScalarKeys(scale, scaleVal);
        const scaleWKeys = extractScalarKeys(scaleWidth, scaleWVal);
        const uniformKeys = extractBoolKeys(uniformScale, uniformVal);
        const rotKeys = extractScalarKeys(rot, rotVal);

        const buildParamData = <T extends TransferParamValue>(
          p: ParamInfo | undefined,
          val: T,
          keys: TransferKeyframe<T>[] | undefined,
        ): TransferParamData<T> => ({
          timeVarying: Boolean(p?.timeVarying && keys && keys.length > 0),
          value: val,
          ...(keys && keys.length > 0 ? { keys } : {}),
        });

        const motionSnapshot: MotionComponentSnapshot = {
          componentMatchName: foundMotion.matchName,
          position: buildParamData(pos, posVal, posKeys),
          scale: buildParamData(scale, scaleVal, scaleKeys),
          ...(scaleWidth ? { scaleWidth: buildParamData(scaleWidth, scaleWVal, scaleWKeys) } : {}),
          uniformScale: buildParamData(uniformScale, uniformVal, uniformKeys),
          rotation: buildParamData(rot, rotVal, rotKeys),
          anchor: buildParamData(anc, ancVal, ancKeys),
        };

        const hasExistingTransform = Boolean(findLastTransformComponent(clip.components));
        const plan = planMotionToTransform(motionSnapshot, {
          shutterAngle: state.shutterAngle,
          onlyIfKeyframed: false,
          keepMotion: !state.resetMotion,
          existingTransformPolicy: 'merge',
          hasExistingTransform,
        });

        if (!plan.ok || plan.value.skipped) continue;

        if (plan.value.addTransformEffect) {
          await ctx.host.call('effect.add', {
            clips: [clip.ref],
            effect: { displayName: 'Transform', matchName: TRANSFORM_MATCH_NAME, kind: 'video' },
          });
        }

        // Re-fetch components to resolve real Transform & Motion indices after effect.add
        const freshComponents = await ctx.host.call('clip.components', { clip: clip.ref, withValues: true });
        const transformComp = findLastTransformComponent(freshComponents);
        if (!transformComp) continue;

        const mapTransferOps = (
          targetComp: ComponentInfo,
          sourceOps: readonly TransferParamOp[],
        ): ParamWriteOp[] => {
          const out: ParamWriteOp[] = [];
          for (const op of sourceOps) {
            const targetParam = resolveTransferParam(targetComp, op.paramName);
            if (!targetParam) continue;
            const paramRef: ParamRef = {
              ...clip.ref,
              componentIndex: targetComp.index,
              matchName: targetComp.matchName,
              paramIndex: targetParam.index,
              displayName: targetParam.displayName,
            };
            if (op.op === 'setStatic') {
              out.push({
                op: 'setStatic',
                param: paramRef,
                value: toWireValue(op.value),
              });
            } else if (op.op === 'setKeys') {
              const keys: KeyframeWire[] = op.keys.map((k) => ({
                ticks: k.ticks,
                value: toWireValue(k.value),
                ...(k.interp !== undefined ? { interp: k.interp } : {}),
              }));
              out.push({
                op: 'setKeys',
                param: paramRef,
                keys,
              });
            } else if (op.op === 'clearKeys') {
              out.push({
                op: 'setTimeVarying',
                param: paramRef,
                on: false,
              });
            }
          }
          return out;
        };

        const transformWriteOps = mapTransferOps(transformComp, plan.value.transformOps);
        if (transformWriteOps.length > 0) {
          await ctx.host.call('param.write', { ops: transformWriteOps });
        }

        if (state.resetMotion && plan.value.motionResetOps.length > 0) {
          const freshMotion = findComponentByEffect(freshComponents, foundMotion.matchName) ?? motion;
          const resetWriteOps = mapTransferOps(freshMotion, plan.value.motionResetOps);
          if (resetWriteOps.length > 0) {
            await ctx.host.call('param.write', { ops: resetWriteOps });
          }
        }

        count++;
      }
      ctx.toast.success(ctx.i18n.t('animator.applyTransfer'), `${count}`);
      return count;
    });
  };

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    applyEase,
    applyRamp,
    applyAnchor,
    applyTransfer,
  };
}
