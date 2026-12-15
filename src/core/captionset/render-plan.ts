// spec: MCP_INTEGRATION §6.2, §6.3
import { sha1Hex } from '../util/hash-sha1';
import type {
  CaptionSet,
  CaptionSetSegment,
  CaptionTarget,
  RenderedSegmentSnapshot,
  RenderState,
} from './model';

export type RenderOp =
  | {
      op: 'create_mogrt';
      segmentId: string;
      clipName: string;
      start: number;
      end: number;
      text: string;
    }
  | {
      op: 'update_mogrt_params';
      segmentId: string;
      clipNodeIds: string[];
      text: string;
    }
  | {
      op: 'create_raster';
      segmentId: string;
      clipName: string;
      start: number;
      end: number;
      text: string;
    }
  | {
      op: 'replace_raster';
      segmentId: string;
      clipNodeIds: string[];
      clipName: string;
      start: number;
      end: number;
      text: string;
    }
  | {
      op: 'retime_clip';
      segmentId: string;
      clipNodeIds: string[];
      start: number;
      end: number;
    }
  | {
      op: 'remove_clip';
      segmentId: string;
      clipNodeIds: string[];
    }
  | {
      op: 'create_caption_track';
      setName: string;
      segmentCount: number;
    }
  | {
      op: 'remove_caption_track';
      trackIndex: number;
    };

export interface RenderPlan {
  target: CaptionTarget;
  fullReRender: boolean;
  ops: RenderOp[];
  warnings: string[];
  nextSegmentSnapshots: Record<string, RenderedSegmentSnapshot>;
}

export interface PlanRenderCapabilities {
  captionsRemove?: boolean;
}

export function formatCaptionClipName(setName: string, segmentIndex: number): string {
  return `TX Caption · ${setName} · ${segmentIndex + 1}`;
}

export function resolveAutoTarget(hasCompatiblePlainMogrt: boolean): 'mogrt' | 'raster' {
  return hasCompatiblePlainMogrt ? 'mogrt' : 'raster';
}

export function snapshotSegment(seg: CaptionSetSegment): RenderedSegmentSnapshot {
  const styleHash = sha1Hex(JSON.stringify(seg.style ?? null));
  const wordsHash = sha1Hex(
    JSON.stringify(
      (seg.words ?? []).map((w) => ({ t: w.text, s: w.start, e: w.end })),
    ),
  );
  return {
    start: seg.start,
    end: seg.end,
    text: seg.text,
    styleHash,
    wordsHash,
  };
}

function snapshotsEqual(a: RenderedSegmentSnapshot, b: RenderedSegmentSnapshot): boolean {
  return (
    a.start === b.start &&
    a.end === b.end &&
    a.text === b.text &&
    a.styleHash === b.styleHash &&
    a.wordsHash === b.wordsHash
  );
}

/**
 * Computes the minimal list of host render operations to synchronize a CaptionSet with the timeline.
 */
export function planRender(
  prevRender: RenderState | null,
  set: CaptionSet,
  target: CaptionTarget,
  caps?: PlanRenderCapabilities,
): RenderPlan {
  const ops: RenderOp[] = [];
  const warnings: string[] = [];
  const nextSegmentSnapshots: Record<string, RenderedSegmentSnapshot> = {};

  for (const seg of set.segments) {
    nextSegmentSnapshots[seg.id] = snapshotSegment(seg);
  }

  // Target: caption-track (cannot be edited in place -> full re-render whenever anything changed)
  if (target === 'caption-track') {
    const prevSnaps = prevRender?.segmentSnapshots;
    let unchanged = false;
    if (prevRender && prevRender.target === 'caption-track') {
      if (prevSnaps) {
        const prevKeys = Object.keys(prevSnaps);
        const nextKeys = Object.keys(nextSegmentSnapshots);
        unchanged =
          prevKeys.length === nextKeys.length &&
          nextKeys.every((k) => {
            const a = prevSnaps[k];
            const b = nextSegmentSnapshots[k];
            return a !== undefined && b !== undefined && snapshotsEqual(a, b);
          });
      } else if (prevRender.renderedRevision === set.revision) {
        unchanged = true;
      }
    }

    if (unchanged) {
      return { target, fullReRender: false, ops: [], warnings: [], nextSegmentSnapshots };
    }

    if (prevRender) {
      if (prevRender.target === 'caption-track') {
        if (caps?.captionsRemove) {
          ops.push({ op: 'remove_caption_track', trackIndex: prevRender.trackIndex });
        } else {
          warnings.push(
            `Previous caption track V${prevRender.trackIndex + 1} remains — delete it in Premiere`,
          );
        }
      } else {
        // Switching from mogrt/raster to caption-track: remove old clips
        for (const [segId, nodeIds] of Object.entries(prevRender.segmentClips)) {
          if (nodeIds.length > 0) {
            ops.push({ op: 'remove_clip', segmentId: segId, clipNodeIds: [...nodeIds] });
          }
        }
      }
    }

    ops.push({
      op: 'create_caption_track',
      setName: set.name,
      segmentCount: set.segments.length,
    });

    return {
      target,
      fullReRender: true,
      ops,
      warnings,
      nextSegmentSnapshots,
    };
  }

  // Target: mogrt or raster (diff-based)
  const sameTarget = prevRender !== null && prevRender.target === target;

  if (!sameTarget) {
    // Clean up previous render if any
    if (prevRender) {
      if (prevRender.target === 'caption-track') {
        if (caps?.captionsRemove) {
          ops.push({ op: 'remove_caption_track', trackIndex: prevRender.trackIndex });
        } else {
          warnings.push(
            `Previous caption track V${prevRender.trackIndex + 1} remains — delete it in Premiere`,
          );
        }
      } else {
        for (const [segId, nodeIds] of Object.entries(prevRender.segmentClips)) {
          if (nodeIds.length > 0) {
            ops.push({ op: 'remove_clip', segmentId: segId, clipNodeIds: [...nodeIds] });
          }
        }
      }
    }

    for (let i = 0; i < set.segments.length; i++) {
      const seg = set.segments[i]!;
      const clipName = formatCaptionClipName(set.name, i);
      if (target === 'mogrt') {
        ops.push({
          op: 'create_mogrt',
          segmentId: seg.id,
          clipName,
          start: seg.start,
          end: seg.end,
          text: seg.text,
        });
      } else {
        ops.push({
          op: 'create_raster',
          segmentId: seg.id,
          clipName,
          start: seg.start,
          end: seg.end,
          text: seg.text,
        });
      }
    }

    return {
      target,
      fullReRender: true,
      ops,
      warnings,
      nextSegmentSnapshots,
    };
  }

  // Same target ('mogrt' or 'raster'): minimal per-segment diff
  const currentById = new Map<string, { seg: CaptionSetSegment; index: number }>(
    set.segments.map((seg, index) => [seg.id, { seg, index }]),
  );

  // 1. Deleted segments
  for (const [segId, nodeIds] of Object.entries(prevRender.segmentClips)) {
    if (!currentById.has(segId) && nodeIds.length > 0) {
      ops.push({ op: 'remove_clip', segmentId: segId, clipNodeIds: [...nodeIds] });
    }
  }

  // 2. Created or modified segments
  for (let i = 0; i < set.segments.length; i++) {
    const seg = set.segments[i]!;
    const existingClips = prevRender.segmentClips[seg.id];
    const clipName = formatCaptionClipName(set.name, i);

    if (!existingClips || existingClips.length === 0) {
      if (target === 'mogrt') {
        ops.push({
          op: 'create_mogrt',
          segmentId: seg.id,
          clipName,
          start: seg.start,
          end: seg.end,
          text: seg.text,
        });
      } else {
        ops.push({
          op: 'create_raster',
          segmentId: seg.id,
          clipName,
          start: seg.start,
          end: seg.end,
          text: seg.text,
        });
      }
      continue;
    }

    const prevSnap = prevRender.segmentSnapshots?.[seg.id];
    const nextSnap = nextSegmentSnapshots[seg.id]!;

    if (!prevSnap) {
      // No snapshot recorded: update params/raster conservatively only if revision changed
      if (prevRender.renderedRevision !== set.revision) {
        if (target === 'mogrt') {
          ops.push({
            op: 'update_mogrt_params',
            segmentId: seg.id,
            clipNodeIds: [...existingClips],
            text: seg.text,
          });
        } else {
          ops.push({
            op: 'replace_raster',
            segmentId: seg.id,
            clipNodeIds: [...existingClips],
            clipName,
            start: seg.start,
            end: seg.end,
            text: seg.text,
          });
        }
      }
      continue;
    }

    const contentChanged =
      prevSnap.text !== nextSnap.text ||
      prevSnap.styleHash !== nextSnap.styleHash ||
      prevSnap.wordsHash !== nextSnap.wordsHash;
    const timingChanged = prevSnap.start !== nextSnap.start || prevSnap.end !== nextSnap.end;

    if (!contentChanged && !timingChanged) {
      continue;
    }

    if (target === 'mogrt') {
      if (contentChanged) {
        ops.push({
          op: 'update_mogrt_params',
          segmentId: seg.id,
          clipNodeIds: [...existingClips],
          text: seg.text,
        });
      }
      if (timingChanged) {
        ops.push({
          op: 'retime_clip',
          segmentId: seg.id,
          clipNodeIds: [...existingClips],
          start: seg.start,
          end: seg.end,
        });
      }
    } else {
      // raster
      if (contentChanged) {
        ops.push({
          op: 'replace_raster',
          segmentId: seg.id,
          clipNodeIds: [...existingClips],
          clipName,
          start: seg.start,
          end: seg.end,
          text: seg.text,
        });
      } else if (timingChanged) {
        ops.push({
          op: 'retime_clip',
          segmentId: seg.id,
          clipNodeIds: [...existingClips],
          start: seg.start,
          end: seg.end,
        });
      }
    }
  }

  return {
    target,
    fullReRender: false,
    ops,
    warnings,
    nextSegmentSnapshots,
  };
}
