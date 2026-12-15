// spec: FEATURES §13.1 (Scanner check: morphcut-unanalyzed, recursive into nests)
import { parseTicks, ticksToSeconds } from '../../time/ticks';
import type {
  ScannerCheckContext,
  ScannerFinding,
  ScannerSequenceSnapshot,
} from './black-gap';

const MORPH_MATCH_RE = /AE\.ADBE\s*MorphCut|morph\s*cut/i;

function scanSequenceForMorphCut(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
  breadcrumbPrefix: readonly string[],
  visitedSequences: ReadonlySet<string>,
  checkRange: boolean,
  out: ScannerFinding[],
): void {
  const nextVisited = new Set(visitedSequences);
  nextVisited.add(snapshot.sequence.sequenceId);

  for (const track of snapshot.videoTracks) {
    if (track.transitions) {
      for (let i = 0; i < track.transitions.length; i++) {
        const tr = track.transitions[i]!;
        if (!MORPH_MATCH_RE.test(tr.matchName ?? '') && !MORPH_MATCH_RE.test(tr.name)) continue;
        const start = parseTicks(tr.startTicks);
        const end = parseTicks(tr.endTicks);
        if (checkRange && (end <= ctx.range.start || start >= ctx.range.end)) continue;

        const keyId = `${snapshot.sequence.sequenceId}:${track.index}:tr:${i}`;
        const banner = ctx.bannerDetections?.[keyId];
        out.push({
          key: `morphcut-unanalyzed:${keyId}`,
          checkId: 'morphcut-unanalyzed',
          severity: banner?.detected ? 'error' : 'warning',
          sequenceId: snapshot.sequence.sequenceId,
          sequenceName: snapshot.sequence.name,
          breadcrumb: [...breadcrumbPrefix, snapshot.sequence.name, track.name],
          trackName: track.name,
          startTicks: tr.startTicks,
          endTicks: tr.endTicks,
          startSec: ticksToSeconds(start),
          endSec: ticksToSeconds(end),
          message: banner?.detected
            ? `Morph Cut banner detected on ${track.name}`
            : `Morph Cut transition on ${track.name} (verify analysis)`,
          fixAction: 'jump',
        });
      }
    }

    for (const clip of track.clips) {
      if (clip.disabled) continue;
      const start = parseTicks(clip.startTicks);
      const end = parseTicks(clip.endTicks);
      if (checkRange && (end <= ctx.range.start || start >= ctx.range.end)) continue;

      if (clip.transitions) {
        for (let i = 0; i < clip.transitions.length; i++) {
          const tr = clip.transitions[i]!;
          if (!MORPH_MATCH_RE.test(tr.matchName ?? '') && !MORPH_MATCH_RE.test(tr.name)) continue;
          const banner = ctx.bannerDetections?.[clip.ref.nodeId];
          out.push({
            key: `morphcut-unanalyzed:${snapshot.sequence.sequenceId}:${clip.ref.nodeId}:tr:${i}`,
            checkId: 'morphcut-unanalyzed',
            severity: banner?.detected ? 'error' : 'warning',
            sequenceId: snapshot.sequence.sequenceId,
            sequenceName: snapshot.sequence.name,
            breadcrumb: [...breadcrumbPrefix, snapshot.sequence.name, track.name],
            trackName: track.name,
            clipNodeId: clip.ref.nodeId,
            clipName: clip.name,
            startTicks: tr.startTicks,
            endTicks: tr.endTicks,
            startSec: ticksToSeconds(tr.startTicks),
            endSec: ticksToSeconds(tr.endTicks),
            message: `Morph Cut transition on "${clip.name}" (verify analysis)`,
            fixAction: 'jump',
          });
        }
      }

      if (clip.components) {
        for (const comp of clip.components) {
          if (!MORPH_MATCH_RE.test(comp.matchName) && !MORPH_MATCH_RE.test(comp.displayName)) continue;
          const banner = ctx.bannerDetections?.[clip.ref.nodeId];
          out.push({
            key: `morphcut-unanalyzed:${snapshot.sequence.sequenceId}:${clip.ref.nodeId}:c:${comp.index}`,
            checkId: 'morphcut-unanalyzed',
            severity: banner?.detected ? 'error' : 'warning',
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
            message: `Morph Cut present on "${clip.name}" (verify analysis)`,
            fixAction: 'jump',
          });
        }
      }

      if (clip.isSequence && clip.nestedSequenceId && ctx.nestedSnapshots) {
        const nested = ctx.nestedSnapshots[clip.nestedSequenceId];
        if (nested && !nextVisited.has(nested.sequence.sequenceId)) {
          scanSequenceForMorphCut(
            nested,
            ctx,
            [...breadcrumbPrefix, snapshot.sequence.name],
            nextVisited,
            false,
            out,
          );
        }
      }
    }
  }
}

export function checkMorphCutUnanalyzed(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  const out: ScannerFinding[] = [];
  scanSequenceForMorphCut(snapshot, ctx, [], new Set(), true, out);
  return out;
}
