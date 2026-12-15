// spec: FEATURES §10.1 (Lowest free unlocked video track allocator)
import { parseTicks } from '../time/ticks';

export interface AllocatableClipSpan {
  startTicks: string | bigint;
  endTicks: string | bigint;
}

export interface AllocatableTrack {
  index: number;
  locked: boolean;
  clips: readonly AllocatableClipSpan[];
}

export interface TrackAllocationResult {
  trackIndex: number;
  needsNewTrack: boolean;
}

/**
 * Finds the lowest unlocked video track with no clip overlapping `[startTicks, endTicks)`.
 * If every existing track is locked or occupied in that interval, returns the next track
 * index above the current highest track with `needsNewTrack: true`.
 */
export function allocateVideoTrack(
  tracks: readonly AllocatableTrack[],
  startTicks: string | bigint,
  endTicks: string | bigint,
): TrackAllocationResult {
  const start = parseTicks(startTicks);
  const end = parseTicks(endTicks);
  if (end <= start) {
    throw new RangeError('endTicks must be strictly greater than startTicks');
  }

  const sorted = [...tracks].sort((a, b) => a.index - b.index);
  for (const track of sorted) {
    if (track.locked) continue;
    let overlaps = false;
    for (let i = 0; i < track.clips.length; i++) {
      const c = track.clips[i]!;
      const cs = parseTicks(c.startTicks);
      const ce = parseTicks(c.endTicks);
      if (cs < end && ce > start) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) {
      return { trackIndex: track.index, needsNewTrack: false };
    }
  }

  const nextIndex = sorted.length > 0 ? (sorted[sorted.length - 1]?.index ?? -1) + 1 : 0;
  return { trackIndex: nextIndex, needsNewTrack: true };
}
