// spec: FEATURES §13.1 (Scanner check: bleed-through)
import { frameRateFromWire } from '../../time/framerate';
import { formatTicks, parseTicks, ticksToSeconds, TICKS_PER_SECOND } from '../../time/ticks';
import { isFullyCoveredBy, type TickInterval } from '../intervals';
import type {
  ScannerCheckContext,
  ScannerFinding,
  ScannerSequenceSnapshot,
} from './black-gap';

const MAX_NEIGHBOUR_GAP_TICKS = 2n * TICKS_PER_SECOND;

export function checkBleedThrough(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  const rate = frameRateFromWire(snapshot.sequence.frameRate);
  const tpf = rate.ticksPerFrame;
  const maxBleedFrames = Math.max(1, ctx.maxBleedFrames ?? 3);
  const maxBleedTicks = BigInt(maxBleedFrames) * tpf;

  const sortedTracks = [...snapshot.videoTracks].sort((a, b) => a.index - b.index);
  const findings: ScannerFinding[] = [];

  for (let ti = 1; ti < sortedTracks.length; ti++) {
    const upper = sortedTracks[ti]!;
    const upperClips = upper.clips
      .filter((c) => !c.disabled)
      .map((c) => ({ clip: c, start: parseTicks(c.startTicks), end: parseTicks(c.endTicks) }))
      .filter((c) => c.end > c.start)
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));

    if (upperClips.length < 2) continue;

    const lowerIntervals: TickInterval[] = [];
    for (let li = 0; li < ti; li++) {
      for (const lc of sortedTracks[li]!.clips) {
        if (lc.disabled) continue;
        const ls = parseTicks(lc.startTicks);
        const le = parseTicks(lc.endTicks);
        if (le > ls) lowerIntervals.push({ start: ls, end: le });
      }
    }
    if (lowerIntervals.length === 0) continue;

    for (let ci = 0; ci < upperClips.length - 1; ci++) {
      const prev = upperClips[ci]!;
      const next = upperClips[ci + 1]!;
      const gapStart = prev.end;
      const gapEnd = next.start;
      const gapTicks = gapEnd - gapStart;

      if (gapTicks <= 0n || gapTicks > maxBleedTicks || gapTicks > MAX_NEIGHBOUR_GAP_TICKS) {
        continue;
      }
      if (gapEnd <= ctx.range.start || gapStart >= ctx.range.end) {
        continue;
      }

      if (isFullyCoveredBy({ start: gapStart, end: gapEnd }, lowerIntervals)) {
        const frames = Math.max(1, Math.round(Number(gapTicks) / Number(tpf)));
        findings.push({
          key: `bleed-through:${snapshot.sequence.sequenceId}:${upper.index}:${gapStart.toString()}:${gapEnd.toString()}`,
          checkId: 'bleed-through',
          severity: 'warning',
          sequenceId: snapshot.sequence.sequenceId,
          sequenceName: snapshot.sequence.name,
          breadcrumb: [snapshot.sequence.name, upper.name],
          trackName: upper.name,
          clipNodeId: prev.clip.ref.nodeId,
          clipName: prev.clip.name,
          startTicks: formatTicks(gapStart),
          endTicks: formatTicks(gapEnd),
          startSec: ticksToSeconds(gapStart),
          endSec: ticksToSeconds(gapEnd),
          message: `Bleed-through gap of ${frames} frame${frames === 1 ? '' : 's'} on ${upper.name} between "${prev.clip.name}" and "${next.clip.name}"`,
          fixAction: 'extend-previous-clip',
          meta: { frames, trackIndex: upper.index, previousClipNodeId: prev.clip.ref.nodeId },
        });
      }
    }
  }

  return findings;
}
