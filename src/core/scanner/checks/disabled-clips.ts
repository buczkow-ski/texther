// spec: FEATURES §13.1 (Scanner check: disabled-clips, recursive into nests)
import { parseTicks, ticksToSeconds } from '../../time/ticks';
import type {
  ScannerCheckContext,
  ScannerFinding,
  ScannerSequenceSnapshot,
} from './black-gap';

function scanDisabled(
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

      if (clip.disabled) {
        out.push({
          key: `disabled-clips:${snapshot.sequence.sequenceId}:${clip.ref.nodeId}`,
          checkId: 'disabled-clips',
          severity: 'info',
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
          message: `Disabled clip "${clip.name}" on ${track.name}`,
          fixAction: 'enable',
        });
      } else if (clip.isSequence && clip.nestedSequenceId && ctx.nestedSnapshots) {
        const nested = ctx.nestedSnapshots[clip.nestedSequenceId];
        if (nested && !nextVisited.has(nested.sequence.sequenceId)) {
          scanDisabled(nested, ctx, [...breadcrumbPrefix, snapshot.sequence.name], nextVisited, false, out);
        }
      }
    }
  }
}

export function checkDisabledClips(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  const out: ScannerFinding[] = [];
  scanDisabled(snapshot, ctx, [], new Set(), true, out);
  return out;
}
