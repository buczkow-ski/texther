// spec: FEATURES §14 (Zoom & Infinity Zoom controller: localized params, snap frame, exponential pair, Auto SFX)
import {
  type ClipSnapshot,
  type ParamWriteOp,
  type SequenceSnapshot,
  type TrackSnapshot,
} from '../../../bridge/host-types';
import { bakeSegment } from '../../../core/animation/bake';
import { resolveCurve } from '../../../core/animation/curves';
import { findComponentByEffect, findLocalizedParam } from '../../../core/premiere/effect-names';
import { frameRateFromWire } from '../../../core/time/framerate';
import { framesToTicks, secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { normBoxToZoomTransform } from '../../../core/zoom/box-math';
import { computeInfinityPair, type InfinityKeySample } from '../../../core/zoom/infinity';
import { pickZoomSfx, type SfxCandidate } from '../../../core/zoom/sfx-pick';
import { type ToolContext } from '../types';
import { createInitialZoomState, reduceZoomState, type ZoomAction, type ZoomState } from './state';

export interface ZoomController {
  getState(): ZoomState;
  dispatch(action: ZoomAction): void;
  subscribe(fn: () => void): () => void;
  snapFrame(): Promise<boolean>;
  applyZoom(): Promise<boolean>;
}

const MOTION_MATCH_NAME = 'AE.ADBE Motion';
const AUDIO_EXT_RE = /\.(wav|mp3|aif|aiff|m4a|ogg|flac)$/i;
const SFX_NAME_HINT_RE = /(whoosh|swoosh|swish|zoom|riser|rise|drop|hit|impact|whip|pan|sfx|transition)/i;

interface ResolvedSfxCandidate extends SfxCandidate {
  readonly existingNodeId?: string;
  readonly bundled?: boolean;
}

function bundledCandidate(ctx: ToolContext, dir: string, entry: unknown): ResolvedSfxCandidate | null {
  if (!entry || typeof entry !== 'object') return null;
  const { id, file, name, durationSec, peakOffsetSec, direction, pan, tags } = entry as Record<
    string,
    unknown
  >;
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof file !== 'string' ||
    !/^[\w-]+\.wav$/i.test(file) ||
    typeof durationSec !== 'number' ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    typeof peakOffsetSec !== 'number' ||
    !(peakOffsetSec >= 0 && peakOffsetSec <= durationSec) ||
    typeof pan !== 'number' ||
    !(pan >= -1 && pan <= 1) ||
    !Array.isArray(tags) ||
    !tags.every((tag: unknown) => typeof tag === 'string')
  )
    return null;
  return {
    id,
    name,
    path: ctx.fs.join(dir, file),
    durationSec,
    peakOffsetSec,
    pan,
    tags,
    bundled: true,
    ...(direction === 'in' || direction === 'out' || direction === 'pan' ? { direction } : {}),
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function compareTicks(a: string, b: string): number {
  const ba = BigInt(a);
  const bb = BigInt(b);
  return ba < bb ? -1 : ba > bb ? 1 : 0;
}

function resolveMotionPosScale(clip: ClipSnapshot) {
  const motion = findComponentByEffect(clip.components, MOTION_MATCH_NAME);
  if (!motion) return null;
  const posParam = findLocalizedParam(motion, 'Position');
  const scaleParam = findLocalizedParam(motion, 'Scale');
  if (!posParam || !scaleParam) return null;
  return { motion, posParam, scaleParam };
}

function resolveInfinityClipPair(
  snap: SequenceSnapshot,
): { clipA: ClipSnapshot; clipB: ClipSnapshot } | null {
  const selected = snap.videoTracks
    .flatMap((t) => t.clips.filter((c) => c.selected))
    .sort((a, b) => compareTicks(a.startTicks, b.startTicks));

  if (selected.length >= 2) {
    return { clipA: selected[0]!, clipB: selected[1]! };
  }

  if (selected.length === 1) {
    const clipA = selected[0]!;
    const track = snap.videoTracks[clipA.ref.trackIndex];
    if (track) {
      const sorted = [...track.clips].sort((a, b) => compareTicks(a.startTicks, b.startTicks));
      const idx = sorted.findIndex((c) => c.ref.nodeId === clipA.ref.nodeId);
      if (idx >= 0 && idx + 1 < sorted.length) {
        return { clipA, clipB: sorted[idx + 1]! };
      }
    }
    return null;
  }

  // No selection: fall back to first two clips on V1 if available
  const v0 = snap.videoTracks[0];
  if (v0 && v0.clips.length >= 2) {
    const sorted = [...v0.clips].sort((a, b) => compareTicks(a.startTicks, b.startTicks));
    return { clipA: sorted[0]!, clipB: sorted[1]! };
  }
  return null;
}

function samplesToOps(
  clip: ClipSnapshot,
  samples: readonly InfinityKeySample[],
  t0: bigint,
  t1: bigint,
): ParamWriteOp[] {
  const params = resolveMotionPosScale(clip);
  if (!params || samples.length === 0) return [];

  const span = Number(t1 - t0);
  const scaleKeys = samples.map((s) => ({
    ticks: (t0 + BigInt(Math.round(span * s.u))).toString(),
    value: s.scalePct,
    interp: 'linear' as const,
  }));
  const posKeys = samples.map((s) => ({
    ticks: (t0 + BigInt(Math.round(span * s.u))).toString(),
    value: [s.positionNorm[0], s.positionNorm[1]],
    interp: 'linear' as const,
  }));

  return [
    {
      op: 'setKeys',
      param: {
        ...clip.ref,
        componentIndex: params.motion.index,
        matchName: params.motion.matchName,
        paramIndex: params.scaleParam.index,
        displayName: params.scaleParam.displayName,
      },
      clearRange: [t0.toString(), t1.toString()],
      keys: scaleKeys,
    },
    {
      op: 'setKeys',
      param: {
        ...clip.ref,
        componentIndex: params.motion.index,
        matchName: params.motion.matchName,
        paramIndex: params.posParam.index,
        displayName: params.posParam.displayName,
      },
      clearRange: [t0.toString(), t1.toString()],
      keys: posKeys,
    },
  ];
}

function findFreeAudioTrackIndex(
  audioTracks: readonly TrackSnapshot[],
  startTicks: bigint,
  endTicks: bigint,
): number {
  for (const track of audioTracks) {
    if (track.locked) continue;
    const overlaps = track.clips.some((c) => {
      const cs = BigInt(c.startTicks);
      const ce = BigInt(c.endTicks);
      return cs < endTicks && ce > startTicks;
    });
    if (!overlaps) return track.index;
  }
  return -1;
}

export function createZoomController(ctx: ToolContext): ZoomController {
  let state = createInitialZoomState();
  let running = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: ZoomAction): void => {
    state = reduceZoomState(state, action);
    notify();
    if (action.type === 'setAutoSfx' && action.enabled) void refreshSfxCandidates();
  };

  const discoverSfxCandidates = async (): Promise<ResolvedSfxCandidate[]> => {
    const byPath = new Map<string, ResolvedSfxCandidate>();

    const scanDir = async (dirPath: string, bundled = false): Promise<void> => {
      try {
        if (!(await ctx.fs.exists(dirPath))) return;
        const entries = await ctx.fs.listDir(dirPath);
        for (const entry of entries) {
          if (!AUDIO_EXT_RE.test(entry)) continue;
          const fullPath = ctx.fs.join(dirPath, entry);
          if (byPath.has(fullPath)) continue;
          let durationSec = 0.6;
          if (ctx.helper.status().state === 'ready') {
            try {
              const info = await ctx.helper.probe(fullPath);
              if (info.durationSec > 0) durationSec = info.durationSec;
            } catch {
              // Keep default duration
            }
          }
          byPath.set(fullPath, {
            id: fullPath,
            path: fullPath,
            name: entry,
            durationSec,
            bundled,
          });
        }
      } catch {
        // Ignore unreadable directories
      }
    };

    const bundledDir = ctx.fs.join(ctx.paths.extensionRoot, 'assets', 'library', 'sfx');
    try {
      const manifest: { version?: unknown; items?: unknown } = JSON.parse(
        await ctx.fs.readText(ctx.fs.join(bundledDir, 'manifest.json')),
      );
      if (manifest.version === 1 && Array.isArray(manifest.items)) {
        for (const entry of manifest.items) {
          const candidate = bundledCandidate(ctx, bundledDir, entry);
          if (candidate) byPath.set(candidate.path, candidate);
        }
      }
    } catch {
      // Older installations can ship loose audio files without a readable manifest.
    }
    if (byPath.size === 0) await scanDir(bundledDir, true);
    await scanDir(ctx.fs.join(ctx.paths.extensionRoot, 'assets', 'sfx'));
    await scanDir(ctx.fs.join(ctx.paths.dataDir, 'sfx'));

    // Also inspect user library index if present
    try {
      const userIndex = await ctx.store.readJson<{
        items?: { id?: string; path?: string; name?: string; durationSec?: number; tags?: string[] }[];
      }>('library/user-index.json', () => ({ items: [] }));
      for (const item of userIndex.items ?? []) {
        if (!item.path || !AUDIO_EXT_RE.test(item.path)) continue;
        if (byPath.has(item.path)) continue;
        byPath.set(item.path, {
          id: item.id ?? item.path,
          path: item.path,
          name: item.name ?? ctx.fs.basename(item.path),
          durationSec: item.durationSec && item.durationSec > 0 ? item.durationSec : 0.6,
          ...(item.tags ? { tags: item.tags } : {}),
        });
      }
    } catch {
      // Ignore missing or unreadable user index
    }

    // Also inspect existing project items that look like SFX audio assets
    try {
      const projItems = await ctx.host.call('project.findItems', {});
      for (const pi of projItems) {
        if (pi.offline || (pi.type !== 'clip' && pi.type !== 'file')) continue;
        const pathOrName = pi.mediaPath ?? pi.name;
        if (!AUDIO_EXT_RE.test(pathOrName) && !AUDIO_EXT_RE.test(pi.name)) continue;
        const looksLikeSfx =
          SFX_NAME_HINT_RE.test(pi.name) ||
          SFX_NAME_HINT_RE.test(pi.treePath) ||
          (pi.mediaPath ? SFX_NAME_HINT_RE.test(pi.mediaPath) : false);
        if (!looksLikeSfx) continue;
        const key = pi.mediaPath ?? pi.nodeId;
        const known = byPath.get(key);
        if (known) {
          byPath.set(key, { ...known, existingNodeId: pi.nodeId });
          continue;
        }
        byPath.set(key, {
          id: pi.nodeId,
          path: pi.mediaPath ?? pi.name,
          name: pi.name,
          durationSec: 0.6,
          existingNodeId: pi.nodeId,
        });
      }
    } catch {
      // Ignore host findItems errors
    }

    return [...byPath.values()];
  };

  // Share an in-flight scan when Apply follows the toggle immediately. Subsequent
  // applications refresh the project items and user library.
  let discovery: Promise<ResolvedSfxCandidate[]> | undefined;
  const refreshSfxCandidates = (): Promise<ResolvedSfxCandidate[]> => {
    discovery ??= discoverSfxCandidates()
      .then((candidates) => {
        const bundled = candidates.filter((candidate) => candidate.bundled).length;
        if (state.autoSfx) dispatch({ type: 'setSfxCounts', bundled, custom: candidates.length - bundled });
        return candidates;
      })
      .finally(() => {
        discovery = undefined;
      });
    return discovery;
  };

  const placeAutoSfx = async (
    snap: SequenceSnapshot,
    transitionStartTicks: bigint,
    transitionDurationSec: number,
  ): Promise<boolean> => {
    const candidates = await refreshSfxCandidates();
    if (candidates.length === 0) {
      ctx.toast.warning(ctx.i18n.t('zoom.noSfxAssets'));
      return false;
    }

    const panOffset = Math.max(-1, Math.min(1, (state.box.x + state.box.w / 2 - 0.5) * 2));
    const pickRes = pickZoomSfx(candidates, {
      targetDurationSec: Math.max(0.05, transitionDurationSec),
      direction: state.direction,
      panOffset,
    });
    if (!pickRes.ok) {
      ctx.toast.warning(ctx.i18n.t('zoom.noSfxAssets'));
      return false;
    }

    const picked = pickRes.value;
    const chosen = picked.candidate as ResolvedSfxCandidate;

    let itemNodeId = chosen.existingNodeId;
    if (!itemNodeId) {
      const imported = await ctx.host.call('project.importFiles', {
        paths: [chosen.path],
        binPath: 'Texther/SFX',
      });
      itemNodeId = imported[0]?.nodeId;
    }
    if (!itemNodeId) return false;

    // Audio peaks can fall between video frames. Preserve the measured sample offset.
    const alignTicks = secondsToTicks(picked.alignOffsetSec);
    const rawStart = transitionStartTicks + alignTicks;
    const sfxStartTicks = rawStart < 0n ? 0n : rawStart;
    const sfxDurTicks = secondsToTicks(picked.trimDurationSec);
    // clip.place overwrites the full source before trimming its tail.
    const sfxEndTicks = sfxStartTicks + secondsToTicks(chosen.durationSec);

    let trackIndex = findFreeAudioTrackIndex(snap.audioTracks, sfxStartTicks, sfxEndTicks);
    if (trackIndex === -1) {
      await ctx.host.call('sequence.addTracks', { video: 0, audio: 1 });
      trackIndex = snap.audioTracks.length;
    }

    await ctx.host.call('clip.place', {
      sequenceId: snap.sequence.sequenceId,
      itemNodeId,
      trackType: 'audio',
      trackIndex,
      startTicks: sfxStartTicks.toString(),
      mode: 'overwrite',
      durationTicks: sfxDurTicks.toString(),
    });
    dispatch({ type: 'sfxPlaced', name: chosen.name });
    return true;
  };

  const snapFrame = async (): Promise<boolean> => {
    if (running) return false;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('zoom.snapFrame'),
        async () => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return false;
          }
          const ticks = await ctx.host.call('sequence.playhead.get');
          const framesDir = ctx.fs.join(ctx.paths.cacheDir, 'frames');
          await ctx.fs.mkdir(framesDir);
          const outPath = ctx.fs.join(framesDir, `zoom-${active.sequenceId}-${ctx.clock.now()}.png`);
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
        { cancellable: false, owner: 'zoom' },
      );
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  const applyZoom = async (): Promise<boolean> => {
    if (running) return false;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('zoom.apply'),
        async () => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return false;
          }
          const snap = await ctx.host.call('sequence.snapshot', {
            sequenceId: active.sequenceId,
            components: true,
          });
          const fr = frameRateFromWire(snap.sequence.frameRate);
          const frame = { w: snap.sequence.width, h: snap.sequence.height };
          const durTicks = framesToTicks(state.durationFrames, fr);

          let sfxAnchorTicks = BigInt(snap.playheadTicks);
          let sfxDurationSec = ticksToSeconds(durTicks);

          if (state.mode === 'infinity') {
            const pairClips = resolveInfinityClipPair(snap);
            if (!pairClips) {
              ctx.toast.warning(ctx.i18n.t('zoom.needTwoClips'));
              return false;
            }
            const { clipA, clipB } = pairClips;
            const pairRes = computeInfinityPair({
              box: { x: state.box.x, y: state.box.y, w: state.box.w, h: state.box.h, rotationDeg: 0 },
              direction: state.direction,
              frame,
              transitionFrames: state.durationFrames,
            });
            if (!pairRes.ok) return false;

            const clipAStart = BigInt(clipA.startTicks);
            const clipAEnd = BigInt(clipA.endTicks);
            const tA0 = clipAEnd - durTicks > clipAStart ? clipAEnd - durTicks : clipAStart;
            const tA1 = clipAEnd;

            const clipBStart = BigInt(clipB.startTicks);
            const clipBEnd = BigInt(clipB.endTicks);
            const tB0 = clipBStart;
            const tB1 = clipBStart + durTicks < clipBEnd ? clipBStart + durTicks : clipBEnd;

            const ops: ParamWriteOp[] = [
              ...samplesToOps(clipA, pairRes.value.clipASamples, tA0, tA1),
              ...samplesToOps(clipB, pairRes.value.clipBSamples, tB0, tB1),
            ];
            if (ops.length === 0) return false;

            await ctx.host.call('param.write', { ops });
            sfxAnchorTicks = tA0;
            sfxDurationSec = ticksToSeconds(tB1 - tA0);
          } else {
            const selected = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
            const clip = selected[0] ?? snap.videoTracks[0]?.clips[0];
            if (!clip) return false;

            const resolved = resolveMotionPosScale(clip);
            if (!resolved) return false;

            const curveRes = resolveCurve('easy-ease');
            const curve = curveRes.ok ? curveRes.value : ([0.33, 0, 0.67, 1] as const);
            const t0 = BigInt(snap.playheadTicks);
            const t1 = t0 + durTicks;

            const ztRes = normBoxToZoomTransform(
              {
                x: state.box.x,
                y: state.box.y,
                w: state.box.w,
                h: state.box.h,
                rotationDeg: 0,
              },
              frame,
            );
            if (!ztRes.ok) return false;

            const fromScale = state.direction === 'in' ? 100 : ztRes.value.scalePct;
            const toScale = state.direction === 'in' ? ztRes.value.scalePct : 100;
            const fromPos: [number, number] =
              state.direction === 'in'
                ? [0.5, 0.5]
                : [ztRes.value.positionNorm[0], ztRes.value.positionNorm[1]];
            const toPos: [number, number] =
              state.direction === 'in'
                ? [ztRes.value.positionNorm[0], ztRes.value.positionNorm[1]]
                : [0.5, 0.5];

            const scaleBaked = bakeSegment({
              t0Ticks: t0,
              t1Ticks: t1,
              v0: fromScale,
              v1: toScale,
              curve,
              frameRate: fr,
              density: '1f',
            });
            const posBaked = bakeSegment({
              t0Ticks: t0,
              t1Ticks: t1,
              v0: fromPos,
              v1: toPos,
              curve,
              frameRate: fr,
              density: '1f',
            });

            const ops: ParamWriteOp[] = [
              {
                op: 'setKeys',
                param: {
                  ...clip.ref,
                  componentIndex: resolved.motion.index,
                  matchName: resolved.motion.matchName,
                  paramIndex: resolved.scaleParam.index,
                  displayName: resolved.scaleParam.displayName,
                },
                clearRange: [t0.toString(), t1.toString()],
                keys: scaleBaked.keys.map((k) => ({
                  ticks: k.ticks.toString(),
                  value: k.value,
                  interp: 'linear',
                })),
              },
              {
                op: 'setKeys',
                param: {
                  ...clip.ref,
                  componentIndex: resolved.motion.index,
                  matchName: resolved.motion.matchName,
                  paramIndex: resolved.posParam.index,
                  displayName: resolved.posParam.displayName,
                },
                clearRange: [t0.toString(), t1.toString()],
                keys: posBaked.keys.map((k) => ({
                  ticks: k.ticks.toString(),
                  value: k.value,
                  interp: 'linear',
                })),
              },
            ];
            await ctx.host.call('param.write', { ops });
            sfxAnchorTicks = t0;
            sfxDurationSec = ticksToSeconds(t1 - t0);
          }

          if (state.autoSfx) {
            await placeAutoSfx(snap, sfxAnchorTicks, sfxDurationSec);
          }

          ctx.toast.success(ctx.i18n.t('zoom.title'));
          return true;
        },
        { cancellable: false, owner: 'zoom' },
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
    snapFrame,
    applyZoom,
  };
}
