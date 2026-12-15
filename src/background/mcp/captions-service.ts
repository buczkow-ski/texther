// spec: FEATURES §2.9, MCP_INTEGRATION §6 (Shared CaptionSet persistence & diff-render executor with Canvas 2D raster rendering and V2+ safe track allocation)
import { type EventBus } from '../../bridge/bus-events';
import { type HostClient } from '../../bridge/host-api';
import { type ClipRef, type HostCapabilities, type TrackSnapshot } from '../../bridge/host-types';
import { type AppPaths, type FileSystem, type KvFileStore } from '../../bridge/storage/types';
import { REELS_STYLE_PRESETS, SAFE_AREAS } from '../../core/captions/data/reels-styles';
import {
  type CaptionSet,
  type CaptionTarget,
  type RenderState,
} from '../../core/captionset/model';
import {
  planRender,
  resolveAutoTarget,
  type RenderPlan,
} from '../../core/captionset/render-plan';
import { isSafeId } from '../../core/mcp/types';
import { frameRateFromWire } from '../../core/time/framerate';
import { secondsToTicks } from '../../core/time/ticks';
import { type TranscriptJson } from '../../core/transcript/schema';
import { writeSrt } from '../../core/transcript/srt';

export interface CaptionRenderSummary {
  done: boolean;
  clipsCreated: number;
  clipsUpdated: number;
  clipsRemoved: number;
  trackIndex: number;
  warnings: string[];
}

export interface CaptionService {
  listSets(sequenceId?: string): Promise<CaptionSet[]>;
  getSet(id: string): Promise<CaptionSet | null>;
  saveSet(set: CaptionSet, byClient?: string): Promise<CaptionSet>;
  deleteSet(id: string): Promise<boolean>;
  saveTranscript(sequenceId: string, transcript: TranscriptJson): Promise<void>;
  getTranscript(sequenceId: string): Promise<TranscriptJson | null>;
  renderSet(
    set: CaptionSet,
    opts?: {
      target?: 'auto' | CaptionTarget;
      trackIndex?: number;
      force?: boolean;
      caps?: HostCapabilities;
    },
  ): Promise<{ set: CaptionSet; summary: CaptionRenderSummary }>;
}

// 1x1 transparent PNG fallback ONLY for headless Node/mock environments without Canvas 2D PNG encoding
const MINIMAL_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

function decodePngDataUrl(dataUrl: string): Uint8Array | null {
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) return null;
  const b64 = dataUrl.slice(prefix.length);
  if (!b64) return null;
  try {
    let out: Uint8Array | null = null;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      if (bin.length < 24) return null;
      out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    } else if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(b64, 'base64');
      if (buf.byteLength < 24) return null;
      out = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    if (out && out[0] === 0x89 && out[1] === 0x50 && out[2] === 0x4e && out[3] === 0x47) {
      return out;
    }
  } catch {
    // ignore headless decode failure
  }
  return null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Renders a real transparent PNG for a caption segment via Canvas 2D when running in a
 * browser/CEP window, falling back to MINIMAL_PNG only in headless test environments.
 */
export function renderCaptionSegmentPng(
  text: string,
  style: CaptionSet['style'],
  width: number,
  height: number,
): Uint8Array {
  if (typeof document === 'undefined') {
    return MINIMAL_PNG;
  }
  const canvas = document.createElement('canvas');
  const w = Math.max(64, Math.round(width || 1920));
  const h = Math.max(64, Math.round(height || 1080));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.toDataURL !== 'function') {
    return MINIMAL_PNG;
  }

  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const settings = style.settings ?? {};
  const preset = style.preset
    ? REELS_STYLE_PRESETS.find((p) => p.id === style.preset || p.name.toLowerCase() === style.preset?.toLowerCase())
    : undefined;

  const scale = Math.max(0.5, Math.min(w, h) / 1080);
  const uppercase = Boolean(settings['uppercase']);
  const displayText = uppercase ? text.toUpperCase() : text;
  const lines = displayText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) lines.push(text.trim() || ' ');

  const fontFamily =
    (typeof settings['fontFamily'] === 'string' && settings['fontFamily'].trim()) ||
    preset?.font.family ||
    'Montserrat';
  const fontWeight =
    (typeof settings['fontWeight'] === 'number' ? settings['fontWeight'] : undefined) ??
    preset?.font.weight ??
    700;
  const baseFontSize =
    (typeof settings['fontSizePx'] === 'number' ? settings['fontSizePx'] : undefined) ??
    preset?.font.sizePx ??
    56;
  const lineHeightFactor = preset?.font.lineHeight ?? 1.25;

  const fillColor =
    (typeof settings['color'] === 'string' && settings['color']) ||
    (typeof settings['fill'] === 'string' && settings['fill']) ||
    preset?.fill ||
    '#FFFFFF';
  const strokeColor =
    (typeof settings['strokeColor'] === 'string' && settings['strokeColor']) ||
    preset?.stroke?.color ||
    '#000000';
  const strokeWidthBase =
    (typeof settings['strokeWidthPx'] === 'number' ? settings['strokeWidthPx'] : undefined) ??
    preset?.stroke?.widthPx ??
    6;
  const backgroundColor =
    (typeof settings['backgroundColor'] === 'string' && settings['backgroundColor']) ||
    preset?.background?.color ||
    'rgba(0, 0, 0, 0.55)';
  const yPercent =
    (typeof settings['yPercent'] === 'number' ? settings['yPercent'] : undefined) ??
    preset?.position.yPercent ??
    84;

  const safe = SAFE_AREAS[preset?.position.safeArea ?? 'none'];
  const safeHorizPx = w * Math.max(0.06, safe.left, safe.right);
  const availW = Math.max(w * 0.5, w - safeHorizPx * 2);

  let fontSize = Math.max(18, Math.round(baseFontSize * scale));
  const makeFont = (sz: number): string =>
    `${fontWeight} ${sz}px "${fontFamily}", "Segoe UI", Arial, sans-serif`;

  ctx.font = makeFont(fontSize);
  let maxLineW = lines.reduce((acc, l) => Math.max(acc, ctx.measureText(l).width), 0);
  const padX = Math.round(fontSize * 0.45);
  const maxTextW = Math.max(48, availW - padX * 2);
  if (maxLineW > maxTextW && maxLineW > 0) {
    fontSize = Math.max(16, Math.floor(fontSize * (maxTextW / maxLineW)));
    ctx.font = makeFont(fontSize);
    maxLineW = lines.reduce((acc, l) => Math.max(acc, ctx.measureText(l).width), 0);
  }

  const lineHeight = fontSize * lineHeightFactor;
  const blockHeight = lines.length * lineHeight;
  const padY = Math.round(fontSize * 0.28);
  const halfBlock = blockHeight / 2 + padY;
  const minY = h * Math.max(0.04, safe.top) + halfBlock;
  const maxY = h * (1 - Math.max(0.04, safe.bottom)) - halfBlock;
  const rawCenterY = h * (yPercent / 100);
  const centerY = minY > maxY ? (minY + maxY) / 2 : Math.max(minY, Math.min(maxY, rawCenterY));
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2;

  if (backgroundColor && backgroundColor !== 'transparent' && maxLineW > 0) {
    ctx.save();
    ctx.fillStyle = backgroundColor;
    drawRoundedRect(
      ctx,
      w / 2 - maxLineW / 2 - padX,
      centerY - blockHeight / 2 - padY,
      maxLineW + padX * 2,
      blockHeight + padY * 2,
      Math.round((preset?.background?.radiusPx ?? 14) * scale),
    );
    ctx.fill();
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const strokeWidth = Math.max(2, strokeWidthBase * scale);

  for (let i = 0; i < lines.length; i++) {
    const y = startY + i * lineHeight;
    const line = lines[i]!;
    ctx.save();
    if (preset?.shadow) {
      ctx.shadowColor = preset.shadow.color;
      ctx.shadowBlur = preset.shadow.blur * scale;
      ctx.shadowOffsetX = preset.shadow.dx * scale;
      ctx.shadowOffsetY = preset.shadow.dy * scale;
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 8 * scale;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2 * scale;
    }
    if (strokeColor && strokeColor !== 'transparent') {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.strokeText(line, w / 2, y);
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
    }
    ctx.fillStyle = fillColor;
    ctx.fillText(line, w / 2, y);
    ctx.restore();
  }

  const encoded = decodePngDataUrl(canvas.toDataURL('image/png'));
  return encoded ?? MINIMAL_PNG;
}

/**
 * Finds an unlocked V2+ video track (index >= 1) that has no clips overlapping [rangeStartTicks, rangeEndTicks].
 * Never returns V1 (index 0) so primary video footage is never overwritten.
 */
export function findSafeCaptionVideoTrack(
  videoTracks: readonly TrackSnapshot[],
  rangeStartTicks: bigint,
  rangeEndTicks: bigint,
): number | null {
  for (const track of videoTracks) {
    if (track.index < 1 || track.locked) continue;
    const hasOverlap = track.clips.some((clip) => {
      const cStart = BigInt(clip.startTicks);
      const cEnd = BigInt(clip.endTicks);
      return cStart < rangeEndTicks && cEnd > rangeStartTicks;
    });
    if (!hasOverlap) return track.index;
  }
  return null;
}

export function createCaptionService(deps: {
  store: KvFileStore;
  host: HostClient;
  fs: FileSystem;
  paths: AppPaths;
  bus: EventBus;
}): CaptionService {
  const { store, host, fs, paths, bus } = deps;

  const setKey = (id: string): string => {
    if (!isSafeId(id)) {
      throw new Error(`Invalid captionSetId: "${id}"`);
    }
    return `captionsets/${id}.json`;
  };
  const transcriptKey = (seqId: string): string => {
    if (!isSafeId(seqId)) {
      throw new Error(`Invalid sequenceId: "${seqId}"`);
    }
    return `transcripts/${seqId}.json`;
  };

  const listSets = async (sequenceId?: string): Promise<CaptionSet[]> => {
    const files = await store.list('captionsets', '.json');
    const out: CaptionSet[] = [];
    for (const f of files) {
      const id = f.replace(/^captionsets[/\\]/i, '').replace(/\.json$/i, '');
      const item = await store.readJson<CaptionSet | null>(setKey(id), () => null);
      if (item && (!sequenceId || item.sequenceId === sequenceId)) {
        out.push(item);
      }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  };

  const getSet = async (id: string): Promise<CaptionSet | null> => {
    return store.readJson<CaptionSet | null>(setKey(id), () => null);
  };

  const saveSet = async (set: CaptionSet, byClient?: string): Promise<CaptionSet> => {
    await store.writeJson(setKey(set.id), set);
    bus.emit('com.texther.captionset.changed', {
      captionSetId: set.id,
      revision: set.revision,
      ...(byClient ? { byClient } : {}),
    });
    return set;
  };

  const deleteSet = async (id: string): Promise<boolean> => {
    const existing = await getSet(id);
    if (!existing) return false;
    await store.remove(setKey(id));
    return true;
  };

  const saveTranscript = async (sequenceId: string, transcript: TranscriptJson): Promise<void> => {
    await store.writeJson(transcriptKey(sequenceId), transcript);
  };

  const getTranscript = async (sequenceId: string): Promise<TranscriptJson | null> => {
    return store.readJson<TranscriptJson | null>(transcriptKey(sequenceId), () => null);
  };

  const renderSet = async (
    set: CaptionSet,
    opts?: {
      target?: 'auto' | CaptionTarget;
      trackIndex?: number;
      force?: boolean;
      caps?: HostCapabilities;
    },
  ): Promise<{ set: CaptionSet; summary: CaptionRenderSummary }> => {
    let snap = await host.call('sequence.snapshot', { sequenceId: set.sequenceId });
    const frameRate = frameRateFromWire(snap.sequence.frameRate);
    const plainMogrtPath = fs.join(paths.extensionRoot, 'assets', 'mogrt', 'captions', 'plain.mogrt');
    const hasPlainMogrt = await fs.exists(plainMogrtPath);

    const requestedTarget = opts?.target ?? set.target ?? 'auto';
    const resolvedTarget: CaptionTarget =
      requestedTarget === 'auto' ? resolveAutoTarget(hasPlainMogrt) : requestedTarget;

    const prevRender = opts?.force ? null : set.render;
    const plan: RenderPlan = planRender(prevRender, set, resolvedTarget, {
      captionsRemove: Boolean(opts?.caps?.captionsCreate),
    });

    const warnings = [...plan.warnings];
    const needsVideoTrack = resolvedTarget === 'raster' || resolvedTarget === 'mogrt';

    let trackIndex: number;
    if (opts?.trackIndex !== undefined) {
      trackIndex = opts.trackIndex;
    } else if (prevRender?.trackIndex !== undefined && prevRender.trackIndex >= 1) {
      trackIndex = prevRender.trackIndex;
    } else if (needsVideoTrack) {
      const rangeStart =
        set.segments.length > 0
          ? secondsToTicks(
              set.segments.reduce((m, s) => Math.min(m, s.start), set.segments[0]!.start),
              frameRate,
              'nearest',
            )
          : 0n;
      const rangeEnd =
        set.segments.length > 0
          ? secondsToTicks(
              set.segments.reduce((m, s) => Math.max(m, s.end), set.segments[0]!.end),
              frameRate,
              'nearest',
            )
          : frameRate.ticksPerFrame;

      const safeExisting = findSafeCaptionVideoTrack(snap.videoTracks, rangeStart, rangeEnd);
      if (safeExisting !== null) {
        trackIndex = safeExisting;
      } else {
        // Never overwrite V1: add a fresh video track above existing tracks
        await host.call('sequence.addTracks', { video: 1, audio: 0 });
        snap = await host.call('sequence.snapshot', { sequenceId: set.sequenceId });
        const afterAdd = findSafeCaptionVideoTrack(snap.videoTracks, rangeStart, rangeEnd);
        trackIndex = afterAdd ?? Math.max(1, snap.videoTracks.length - 1);
      }
    } else {
      trackIndex = Math.max(1, snap.videoTracks.length - 1);
    }

    const segmentClips: Record<string, string[]> = prevRender
      ? Object.fromEntries(Object.entries(prevRender.segmentClips).map(([k, v]) => [k, [...v]]))
      : {};

    let clipsCreated = 0;
    let clipsUpdated = 0;
    let clipsRemoved = 0;
    let srtPath = prevRender?.srtPath;

    const proj = await host.call('project.info');
    const mediaDir = paths.projectMediaDir(proj?.path ?? null, 'Captions');
    await fs.mkdir(mediaDir);

    const findClipRef = (nodeId: string): ClipRef | null => {
      for (const tr of snap.videoTracks) {
        const found = tr.clips.find((c) => c.ref.nodeId === nodeId);
        if (found) return found.ref;
      }
      return null;
    };

    const seqWidth = snap.sequence.width || 1920;
    const seqHeight = snap.sequence.height || 1080;

    for (const op of plan.ops) {
      if (op.op === 'create_mogrt') {
        const startTicks = secondsToTicks(op.start, frameRate, 'nearest');
        const endTicks = secondsToTicks(op.end, frameRate, 'nearest');
        const ref = await host.call('mogrt.import', {
          path: plainMogrtPath,
          startTicks: startTicks.toString(),
          videoTrack: trackIndex,
          audioTrack: 0,
          durationTicks: (endTicks - startTicks > 0n ? endTicks - startTicks : frameRate.ticksPerFrame).toString(),
        });
        await host.call('mogrt.setParams', { clip: ref, values: [{ name: 'Text', value: op.text }] });
        await host.call('clip.setProps', {
          clip: ref,
          name: op.clipName,
          startTicks: startTicks.toString(),
          endTicks: endTicks.toString(),
        });
        segmentClips[op.segmentId] = [ref.nodeId];
        clipsCreated++;
      } else if (op.op === 'update_mogrt_params') {
        for (const nodeId of op.clipNodeIds) {
          const ref = findClipRef(nodeId);
          if (ref) {
            await host.call('mogrt.setParams', { clip: ref, values: [{ name: 'Text', value: op.text }] });
            clipsUpdated++;
          }
        }
      } else if (op.op === 'create_raster' || op.op === 'replace_raster') {
        if (op.op === 'replace_raster') {
          const toRemove = op.clipNodeIds.map(findClipRef).filter((r): r is ClipRef => r !== null);
          if (toRemove.length > 0) {
            await host.call('clip.remove', { clips: toRemove, ripple: false });
            clipsRemoved += toRemove.length;
          }
        }
        const pngPath = fs.join(mediaDir, `${set.id}-${op.segmentId}-r${set.revision}.png`);
        const pngBytes = renderCaptionSegmentPng(op.text, set.style, seqWidth, seqHeight);
        await fs.writeBinary(pngPath, pngBytes);
        const imported = await host.call('project.importFiles', {
          paths: [pngPath],
          binPath: 'Texther/Captions',
        });
        if (imported[0]) {
          const startTicks = secondsToTicks(op.start, frameRate, 'nearest');
          const endTicks = secondsToTicks(op.end, frameRate, 'nearest');
          const placed = await host.call('clip.place', {
            sequenceId: set.sequenceId,
            itemNodeId: imported[0].nodeId,
            trackType: 'video',
            trackIndex,
            startTicks: startTicks.toString(),
            durationTicks: (endTicks - startTicks > 0n ? endTicks - startTicks : frameRate.ticksPerFrame).toString(),
            mode: 'overwrite',
          });
          await host.call('clip.setProps', {
            clip: placed,
            name: op.clipName,
            startTicks: startTicks.toString(),
            endTicks: endTicks.toString(),
          });
          segmentClips[op.segmentId] = [placed.nodeId];
          if (op.op === 'replace_raster') clipsUpdated++;
          else clipsCreated++;
        }
      } else if (op.op === 'retime_clip') {
        for (const nodeId of op.clipNodeIds) {
          const ref = findClipRef(nodeId);
          if (ref) {
            await host.call('clip.setProps', {
              clip: ref,
              startTicks: secondsToTicks(op.start, frameRate, 'nearest').toString(),
              endTicks: secondsToTicks(op.end, frameRate, 'nearest').toString(),
            });
            clipsUpdated++;
          }
        }
      } else if (op.op === 'remove_clip') {
        const toRemove = op.clipNodeIds.map(findClipRef).filter((r): r is ClipRef => r !== null);
        if (toRemove.length > 0) {
          await host.call('clip.remove', { clips: toRemove, ripple: false });
          clipsRemoved += toRemove.length;
        }
        delete segmentClips[op.segmentId];
      } else if (op.op === 'create_caption_track') {
        const srtContent = writeSrt(
          set.segments.map((s) => ({
            id: s.id,
            start: s.start,
            end: s.end,
            lines: s.text.split('\n'),
            words: s.words ?? [],
            ...(s.speaker ? { speaker: s.speaker } : {}),
          })),
        );
        srtPath = fs.join(mediaDir, `${set.id}-r${set.revision}.srt`);
        await fs.writeText(srtPath, srtContent);
        await host.call('captions.createTrackFromSrt', {
          srtPath,
          format: 'subtitle',
          startTicks: '0',
        });
        clipsCreated += set.segments.length;
      }
    }

    const nextRender: RenderState = {
      target: resolvedTarget,
      trackIndex,
      segmentClips,
      ...(srtPath ? { srtPath } : {}),
      renderedRevision: set.revision,
      segmentSnapshots: plan.nextSegmentSnapshots,
    };

    const updatedSet: CaptionSet = {
      ...set,
      target: resolvedTarget,
      render: nextRender,
      updatedAt: new Date().toISOString(),
    };
    await saveSet(updatedSet);

    return {
      set: updatedSet,
      summary: {
        done: true,
        clipsCreated,
        clipsUpdated,
        clipsRemoved,
        trackIndex,
        warnings,
      },
    };
  };

  return {
    listSets,
    getSet,
    saveSet,
    deleteSet,
    saveTranscript,
    getTranscript,
    renderSet,
  };
}
