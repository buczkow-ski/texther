// spec: FEATURES §13.1 (Scanner check: warp-unanalyzed, recursive into nests)
import { resolveEffectMatchName } from '../../premiere/effect-names';
import { parseTicks, ticksToSeconds } from '../../time/ticks';
import type {
  ScannerCheckContext,
  ScannerComponentInfo,
  ScannerFinding,
  ScannerSequenceSnapshot,
} from './black-gap';

const WARP_MATCH_NAME = 'AE.ADBE SubspaceStabilizer';

function isWarpStabilizerComponent(comp: ScannerComponentInfo): boolean {
  if (comp.matchName === WARP_MATCH_NAME) return true;
  if (resolveEffectMatchName(comp.matchName) === WARP_MATCH_NAME) return true;
  if (resolveEffectMatchName(comp.displayName) === WARP_MATCH_NAME) return true;
  return /warp\s*stabilizer|subspace\s*stabilizer/i.test(comp.displayName);
}

function isExplicitlyAnalyzed(comp: ScannerComponentInfo): boolean {
  for (const p of comp.params) {
    if (/status/i.test(p.displayName) && typeof p.value === 'string') {
      const val = p.value.trim().toLowerCase();
      if (val === 'analyzed' || val === 'complete' || val === 'stabilization complete') {
        return true;
      }
    }
  }
  return false;
}

function scanSequenceForWarp(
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
    for (const clip of track.clips) {
      if (clip.disabled) continue;
      const start = parseTicks(clip.startTicks);
      const end = parseTicks(clip.endTicks);
      if (checkRange && (end <= ctx.range.start || start >= ctx.range.end)) continue;

      if (clip.components) {
        for (const comp of clip.components) {
          if (!isWarpStabilizerComponent(comp)) continue;
          const banner = ctx.bannerDetections?.[clip.ref.nodeId];
          if (!banner?.detected && isExplicitlyAnalyzed(comp)) continue;

          const severity = banner?.detected ? 'error' : 'warning';
          out.push({
            key: `warp-unanalyzed:${snapshot.sequence.sequenceId}:${clip.ref.nodeId}:${comp.index}`,
            checkId: 'warp-unanalyzed',
            severity,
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
            message: banner?.detected
              ? `Warp Stabilizer banner detected on "${clip.name}" (confidence ${(banner.confidence * 100).toFixed(0)}%)`
              : `Warp Stabilizer present on "${clip.name}" (verify analysis)`,
            fixAction: 'jump',
            meta: {
              componentIndex: comp.index,
              ...(banner ? { bannerConfidence: banner.confidence } : {}),
            },
          });
        }
      }

      if (clip.isSequence && clip.nestedSequenceId && ctx.nestedSnapshots) {
        const nested = ctx.nestedSnapshots[clip.nestedSequenceId];
        if (nested && !nextVisited.has(nested.sequence.sequenceId)) {
          scanSequenceForWarp(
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

export function checkWarpUnanalyzed(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  const out: ScannerFinding[] = [];
  scanSequenceForWarp(snapshot, ctx, [], new Set(), true, out);
  return out;
}
