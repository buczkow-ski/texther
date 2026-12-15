// spec: FEATURES §13 (Tracker controller: KLT point / stabilize / planar via HelperApi + real Premiere param.write)
import {
  type ClipSnapshot,
  type ComponentInfo,
  type ParamInfo,
  type ParamRef,
  type ParamValue,
  type ParamWriteOp,
} from '../../../bridge/host-types';
import { findComponentByEffect, findLocalizedParam } from '../../../core/premiere/effect-names';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { mapTrackToCornerPin } from '../../../core/tracker/cornerpin';
import {
  mediaToSequenceAtTime,
  type KeyframedMotion,
  type MediaSize,
  type MotionKeyframe,
} from '../../../core/tracker/mapping';
import { smoothTrackFrames } from '../../../core/tracker/smoothing';
import { computeStabilizePlan } from '../../../core/tracker/stabilize';
import { type ToolContext } from '../types';
import {
  createInitialTrackerState,
  reduceTrackerState,
  type TrackerAction,
  type TrackerState,
} from './state';

export interface TrackerController {
  getState(): TrackerState;
  dispatch(action: TrackerAction): void;
  subscribe(fn: () => void): () => void;
  loadFrame(): Promise<boolean>;
  runTrack(): Promise<number>;
}

const MOTION_MATCH_NAME = 'AE.ADBE Motion';
const CORNER_PIN_MATCH_NAME = 'AE.ADBE Corner Pin';

const CORNER_PIN_PARAM_ALIASES: readonly {
  readonly index: number;
  readonly aliases: readonly string[];
  readonly normKey: 'upperLeftNorm' | 'upperRightNorm' | 'lowerLeftNorm' | 'lowerRightNorm';
  readonly pxKey: 'upperLeftPx' | 'upperRightPx' | 'lowerLeftPx' | 'lowerRightPx';
}[] = [
  {
    index: 0,
    aliases: ['upper left', 'lewy górny', 'lewy gorny', 'oben links', 'coin supérieur gauche', 'superior izquierda'],
    normKey: 'upperLeftNorm',
    pxKey: 'upperLeftPx',
  },
  {
    index: 1,
    aliases: ['upper right', 'prawy górny', 'prawy gorny', 'oben rechts', 'coin supérieur droit', 'superior derecha'],
    normKey: 'upperRightNorm',
    pxKey: 'upperRightPx',
  },
  {
    index: 2,
    aliases: ['lower left', 'lewy dolny', 'unten links', 'coin inférieur gauche', 'inferior izquierda'],
    normKey: 'lowerLeftNorm',
    pxKey: 'lowerLeftPx',
  },
  {
    index: 3,
    aliases: ['lower right', 'prawy dolny', 'unten rechts', 'coin inférieur droit', 'inferior derecha'],
    normKey: 'lowerRightNorm',
    pxKey: 'lowerRightPx',
  },
];

export function buildClampedRoi(
  point: readonly [number, number],
  size = 0.1,
): { x: number; y: number; w: number; h: number } {
  const w = Math.max(0.02, Math.min(1, size));
  const h = Math.max(0.02, Math.min(1, size));
  const cx = Math.max(0, Math.min(1, Number.isFinite(point[0]) ? point[0] : 0.5));
  const cy = Math.max(0, Math.min(1, Number.isFinite(point[1]) ? point[1] : 0.5));
  const x = Math.max(0, Math.min(1 - w, cx - w / 2));
  const y = Math.max(0, Math.min(1 - h, cy - h / 2));
  return { x, y, w, h };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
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
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function toBool(val: ParamValue | undefined, fallback: boolean): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  return fallback;
}

function extractKeyframedMotion(clip: ClipSnapshot): KeyframedMotion {
  const motion = findComponentByEffect(clip.components, MOTION_MATCH_NAME);
  if (!motion) {
    return {
      fallback: {
        position: [0.5, 0.5],
        scale: 100,
        uniform: true,
        rotation: 0,
        anchor: [0.5, 0.5],
      },
    };
  }
  const posParam = findLocalizedParam(motion, 'Position');
  const scaleParam = findLocalizedParam(motion, 'Scale');
  const scaleWParam = findLocalizedParam(motion, 'Scale Width');
  const uniformParam = findLocalizedParam(motion, 'Uniform Scale');
  const rotParam = findLocalizedParam(motion, 'Rotation');
  const ancParam = findLocalizedParam(motion, 'Anchor Point');

  const posVal = toPointTuple(posParam?.value, [0.5, 0.5]);
  const scaleVal = toScalar(scaleParam?.value, 100);
  const scaleWVal = scaleWParam ? toScalar(scaleWParam.value, scaleVal) : undefined;
  const uniformVal = uniformParam ? toBool(uniformParam.value, true) : true;
  const rotVal = toScalar(rotParam?.value, 0);
  const ancVal = toPointTuple(ancParam?.value, [0.5, 0.5]);

  const toPointKeys = (
    p: ParamInfo | undefined,
    fb: readonly [number, number],
  ): MotionKeyframe<readonly [number, number]>[] | undefined => {
    if (!p?.timeVarying || !p.keys || p.keys.length === 0) return undefined;
    return p.keys.map((k) => ({
      timeSec: ticksToSeconds(BigInt(k.ticks)),
      value: toPointTuple(k.value, fb),
    }));
  };
  const toScalarKeys = (
    p: ParamInfo | undefined,
    fb: number,
  ): MotionKeyframe<number>[] | undefined => {
    if (!p?.timeVarying || !p.keys || p.keys.length === 0) return undefined;
    return p.keys.map((k) => ({
      timeSec: ticksToSeconds(BigInt(k.ticks)),
      value: toScalar(k.value, fb),
    }));
  };

  const positionKeys = toPointKeys(posParam, posVal);
  const scaleKeys = toScalarKeys(scaleParam, scaleVal);
  const scaleWKeys = scaleWVal !== undefined ? toScalarKeys(scaleWParam, scaleWVal) : undefined;
  const rotationKeys = toScalarKeys(rotParam, rotVal);
  const anchorKeys = toPointKeys(ancParam, ancVal);

  return {
    ...(positionKeys ? { position: positionKeys } : {}),
    ...(scaleKeys ? { scale: scaleKeys } : {}),
    ...(scaleWKeys ? { scaleW: scaleWKeys } : {}),
    ...(rotationKeys ? { rotation: rotationKeys } : {}),
    ...(anchorKeys ? { anchor: anchorKeys } : {}),
    fallback: {
      position: posVal,
      scale: scaleVal,
      ...(scaleWVal !== undefined ? { scaleW: scaleWVal } : {}),
      uniform: uniformVal,
      rotation: rotVal,
      anchor: ancVal,
    },
  };
}

function findCornerPinParam(
  comp: ComponentInfo,
  corner: (typeof CORNER_PIN_PARAM_ALIASES)[number],
): ParamInfo | undefined {
  const byAlias = comp.params.find((p) => {
    const norm = p.displayName.trim().toLowerCase();
    return corner.aliases.includes(norm);
  });
  if (byAlias) return byAlias;
  const byIdx = comp.params.find((p) => p.index === corner.index);
  return byIdx;
}

function isPixelSpaceCornerParam(param: ParamInfo): boolean {
  if (Array.isArray(param.value) && param.value.length >= 2) {
    return Math.abs(Number(param.value[0])) > 2 || Math.abs(Number(param.value[1])) > 2;
  }
  return false;
}

export function createTrackerController(ctx: ToolContext): TrackerController {
  let state = createInitialTrackerState();
  let running = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: TrackerAction): void => {
    state = reduceTrackerState(state, action);
    notify();
  };

  const ensureHelperReady = async (): Promise<void> => {
    if (ctx.helper.status().state === 'ready') return;
    try {
      await ctx.helper.health();
    } catch {
      await ctx.helper.start();
    }
  };

  const resolveMediaSize = async (mediaPath: string | null, fallback: MediaSize): Promise<MediaSize> => {
    if (!mediaPath) return fallback;
    try {
      const info = await ctx.helper.probe(mediaPath);
      if (info.width !== undefined && info.height !== undefined && info.width > 0 && info.height > 0) {
        return { w: info.width, h: info.height, pixelAspect: 1 };
      }
    } catch {
      // Fallback to sequence dimensions when probe fails
    }
    return fallback;
  };

  const loadFrame = async (): Promise<boolean> => {
    if (running) return false;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('tracker.loadFrame'),
        async () => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return false;
          }
          const ticks = await ctx.host.call('sequence.playhead.get');
          const framesDir = ctx.fs.join(ctx.paths.cacheDir, 'frames');
          await ctx.fs.mkdir(framesDir);
          const outPath = ctx.fs.join(framesDir, `tracker-${active.sequenceId}-${ctx.clock.now()}.png`);
          const exported = await ctx.host.call('sequence.exportFramePng', { ticks, path: outPath });
          const bytes = await ctx.fs.readBinary(exported.path);
          const dataUrl = `data:image/png;base64,${bytesToBase64(bytes)}`;
          dispatch({
            type: 'setFrame',
            dataUrl,
            width: exported.width,
            height: exported.height,
          });
          return true;
        },
        { cancellable: false, owner: 'tracker' },
      );
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  const runTrack = async (): Promise<number> => {
    if (running) return 0;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('tracker.run'),
        async (signal, report) => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return 0;
          }
          const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId, components: true });
          const fr = frameRateFromWire(snap.sequence.frameRate);
          const allVideoClips = snap.videoTracks.flatMap((t) => t.clips);
          const selectedClips = allVideoClips.filter((c) => c.selected);
          const sourceClip =
            selectedClips.find((c) => Boolean(c.mediaPath)) ??
            allVideoClips.find((c) => Boolean(c.mediaPath));
          if (!sourceClip || !sourceClip.mediaPath) return 0;

          // If two clips are selected, apply tracked motion/corner-pin to the second selected clip (e.g. overlay).
          const targetClip =
            selectedClips.length >= 2
              ? (selectedClips.find((c) => c.ref.nodeId !== sourceClip.ref.nodeId) ?? sourceClip)
              : sourceClip;

          await ensureHelperReady();
          if (signal.aborted) return 0;

          const srcInSec = ticksToSeconds(BigInt(sourceClip.inTicks));
          const srcOutSec = ticksToSeconds(BigInt(sourceClip.outTicks));
          const clipStartTicks = BigInt(sourceClip.startTicks);
          const clipStartSec = ticksToSeconds(clipStartTicks);
          const roi = buildClampedRoi(state.point, 0.1);
          const quad: [number, number][] = [
            [roi.x, roi.y],
            [roi.x + roi.w, roi.y],
            [roi.x, roi.y + roi.h],
            [roi.x + roi.w, roi.y + roi.h],
          ];

          const job = await ctx.helper.track({
            video: { kind: 'file', path: sourceClip.mediaPath },
            startSec: srcInSec,
            endSec: srcOutSec,
            fps: fr.fps,
            direction: 'forward',
            mode: state.mode,
            roi,
            ...(state.mode === 'planar' ? { quad } : {}),
            params: {
              maxFeatures: 64,
              winSize: 15,
              pyramidLevels: 3,
              fbErrorPx: 1.5,
              ransacPx: 3.0,
              analysisWidth: 640,
            },
          });

          const onAbort = (): void => {
            void job.cancel().catch(() => {});
          };
          signal.addEventListener('abort', onAbort, { once: true });
          const unsubProg = job.progress$.subscribe((p) => {
            report.setProgress(p.progress, p.stage, p.etaMs);
          });

          let result;
          try {
            result = await job.result;
          } finally {
            unsubProg();
            signal.removeEventListener('abort', onAbort);
          }

          if (signal.aborted) return 0;

          const smoothed = smoothTrackFrames(result.frames, state.smoothing);
          const seqSize: MediaSize = {
            w: snap.sequence.width,
            h: snap.sequence.height,
            pixelAspect: snap.sequence.pixelAspect || 1,
          };
          const sourceMedia = await resolveMediaSize(sourceClip.mediaPath, seqSize);
          const sourceMotion = extractKeyframedMotion(sourceClip);

          const toTimelineTicks = (frameTimeSec: number): string => {
            const offsetSec = Math.max(0, frameTimeSec - srcInSec);
            return (clipStartTicks + secondsToTicks(offsetSec, fr, 'nearest')).toString();
          };
          const toTimelineSec = (frameTimeSec: number): number => {
            return clipStartSec + Math.max(0, frameTimeSec - srcInSec);
          };

          if (state.mode === 'point') {
            const targetMotion = findComponentByEffect(targetClip.components, MOTION_MATCH_NAME);
            const posParam = targetMotion ? findLocalizedParam(targetMotion, 'Position') : undefined;
            if (targetMotion && posParam) {
              const keys = smoothed
                .filter((f) => f.ok && f.point !== undefined)
                .map((f) => {
                  const seqPt = mediaToSequenceAtTime(
                    f.point!,
                    toTimelineSec(f.timeSec),
                    sourceMedia,
                    sourceMotion,
                    seqSize,
                  );
                  return {
                    ticks: toTimelineTicks(f.timeSec),
                    value: [seqPt[0], seqPt[1]],
                    interp: 'linear' as const,
                  };
                });
              if (keys.length > 0) {
                await ctx.host.call('param.write', {
                  ops: [
                    {
                      op: 'setKeys',
                      param: {
                        ...targetClip.ref,
                        componentIndex: targetMotion.index,
                        matchName: targetMotion.matchName,
                        paramIndex: posParam.index,
                        displayName: posParam.displayName,
                      },
                      keys,
                    },
                  ],
                });
              }
            }
          } else if (state.mode === 'stabilize') {
            const planRes = computeStabilizePlan(smoothed, seqSize, {
              smoothWindow: state.smoothing,
              maxZoomPct: state.maxZoomPct,
            });
            if (planRes.ok) {
              const srcMotionComp = findComponentByEffect(sourceClip.components, MOTION_MATCH_NAME);
              const posParam = srcMotionComp ? findLocalizedParam(srcMotionComp, 'Position') : undefined;
              const scaleParam = srcMotionComp ? findLocalizedParam(srcMotionComp, 'Scale') : undefined;
              const rotParam = srcMotionComp ? findLocalizedParam(srcMotionComp, 'Rotation') : undefined;

              const ops: ParamWriteOp[] = [];
              if (srcMotionComp && posParam) {
                ops.push({
                  op: 'setKeys',
                  param: {
                    ...sourceClip.ref,
                    componentIndex: srcMotionComp.index,
                    matchName: srcMotionComp.matchName,
                    paramIndex: posParam.index,
                    displayName: posParam.displayName,
                  },
                  keys: planRes.value.keys.map((k) => ({
                    ticks: toTimelineTicks(k.timeSec),
                    value: [k.position[0], k.position[1]],
                    interp: 'linear',
                  })),
                });
              }
              if (srcMotionComp && scaleParam) {
                ops.push({
                  op: 'setKeys',
                  param: {
                    ...sourceClip.ref,
                    componentIndex: srcMotionComp.index,
                    matchName: srcMotionComp.matchName,
                    paramIndex: scaleParam.index,
                    displayName: scaleParam.displayName,
                  },
                  keys: planRes.value.keys.map((k) => ({
                    ticks: toTimelineTicks(k.timeSec),
                    value: k.scalePct,
                    interp: 'linear',
                  })),
                });
              }
              if (srcMotionComp && rotParam && planRes.value.keys.some((k) => Math.abs(k.rotation) > 1e-6)) {
                ops.push({
                  op: 'setKeys',
                  param: {
                    ...sourceClip.ref,
                    componentIndex: srcMotionComp.index,
                    matchName: srcMotionComp.matchName,
                    paramIndex: rotParam.index,
                    displayName: rotParam.displayName,
                  },
                  keys: planRes.value.keys.map((k) => ({
                    ticks: toTimelineTicks(k.timeSec),
                    value: k.rotation,
                    interp: 'linear',
                  })),
                });
              }
              if (ops.length > 0) {
                await ctx.host.call('param.write', { ops });
              }
            }
          } else if (state.mode === 'planar') {
            const targetMedia = await resolveMediaSize(targetClip.mediaPath, seqSize);
            const targetMotion = extractKeyframedMotion(targetClip);
            const cpRes = mapTrackToCornerPin(
              smoothed,
              sourceMedia,
              sourceMotion,
              targetMedia,
              targetMotion,
              seqSize,
            );
            if (cpRes.ok && cpRes.value.length > 0) {
              let cornerPinComp = findComponentByEffect(targetClip.components, CORNER_PIN_MATCH_NAME);
              if (!cornerPinComp) {
                await ctx.host.call('effect.add', {
                  clips: [targetClip.ref],
                  effect: {
                    kind: 'video',
                    displayName: 'Corner Pin',
                    matchName: CORNER_PIN_MATCH_NAME,
                  },
                });
                const freshComps = await ctx.host.call('clip.components', {
                  clip: targetClip.ref,
                  withValues: true,
                });
                const matches = freshComps.filter(
                  (c) => findComponentByEffect([c], CORNER_PIN_MATCH_NAME) !== undefined,
                );
                cornerPinComp = matches.length > 0 ? matches[matches.length - 1] : undefined;
              }
              if (cornerPinComp) {
                const ops: ParamWriteOp[] = [];
                for (const corner of CORNER_PIN_PARAM_ALIASES) {
                  const cpParam = findCornerPinParam(cornerPinComp, corner);
                  if (!cpParam) continue;
                  const usePx = isPixelSpaceCornerParam(cpParam);
                  const paramRef: ParamRef = {
                    ...targetClip.ref,
                    componentIndex: cornerPinComp.index,
                    matchName: cornerPinComp.matchName,
                    paramIndex: cpParam.index,
                    displayName: cpParam.displayName,
                  };
                  ops.push({
                    op: 'setKeys',
                    param: paramRef,
                    keys: cpRes.value.map((k) => {
                      const pt = usePx ? k[corner.pxKey] : k[corner.normKey];
                      return {
                        ticks: toTimelineTicks(k.timeSec),
                        value: [pt[0], pt[1]],
                        interp: 'linear',
                      };
                    }),
                  });
                }
                if (ops.length > 0) {
                  await ctx.host.call('param.write', { ops });
                }
              }
            }
          }

          dispatch({ type: 'setTrackedFrames', count: smoothed.length });
          ctx.toast.success(
            ctx.i18n.t('tracker.title'),
            ctx.i18n.t('tracker.framesCount', { count: smoothed.length }),
          );
          return smoothed.length;
        },
        { cancellable: true, owner: 'tracker' },
      );
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    loadFrame,
    runTrack,
  };
}
