// spec: FEATURES §13.1 (Scanner check: offline clips, recursive into nests)
import { parseTicks, ticksToSeconds } from '../../time/ticks';
import type {
  ScannerCheckContext,
  ScannerFinding,
  ScannerSequenceSnapshot,
} from './black-gap';

function scanOffline(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
  breadcrumbPrefix: readonly string[],
  visited: ReadonlySet<string>,
  checkRange: boolean,
  out: ScannerFinding[],
): void {
  const nextVisited = new Set(visited);
  nextVisited.add(snapshot.sequence.sequenceId);

  const allTracks = [...snapshot.videoTracks, ...snapshot.audioTracks];
  for (const track of allTracks) {
    for (const clip of track.clips) {
      const start = parseTicks(clip.startTicks);
      const end = parseTicks(clip.endTicks);
      if (checkRange && (end <= ctx.range.start || start >= ctx.range.end)) continue;

      if (clip.offline) {
        out.push({
          key: `offline:${snapshot.sequence.sequenceId}:${clip.ref.nodeId}`,
          checkId: 'offline',
          severity: 'error',
          sequenceId: snapshot.sequence.sequenceId,
          sequenceName: snapshot.sequence.name,
          breadcrumb: [...breadcrumbPrefix, snapshot.sequence.name, track.name],
          trackName: track.name,
          clipNodeId: clip.ref.nodeId,
          clipName: clip.name,
          startTicks: clip.startTicks,
          endTicks: clip.endTicks,
          startSec: ticksToSeconds(start),
          endSec: ticksToSeconds(end),
          message: `Offline media: "${clip.name}"`,
          fixAction: 'reveal-in-project',
          meta: {
            ...(clip.projectItemNodeId ? { projectItemNodeId: clip.projectItemNodeId } : {}),
            ...(clip.mediaPath ? { mediaPath: clip.mediaPath } : {}),
          },
        });
      }

      if (clip.isSequence && clip.nestedSequenceId && ctx.nestedSnapshots) {
        const nested = ctx.nestedSnapshots[clip.nestedSequenceId];
        if (nested && !nextVisited.has(nested.sequence.sequenceId)) {
          scanOffline(nested, ctx, [...breadcrumbPrefix, snapshot.sequence.name], nextVisited, false, out);
        }
      }
    }
  }
}

export function checkOfflineClips(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  const out: ScannerFinding[] = [];
  scanOffline(snapshot, ctx, [], new Set(), true, out);
  return out;
}
