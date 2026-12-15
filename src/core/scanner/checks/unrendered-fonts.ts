// spec: FEATURES §13.1 (Scanner check: unrendered-mogrt-fonts, recursive into nests)
import { parseTicks, ticksToSeconds } from '../../time/ticks';
import type {
  ScannerCheckContext,
  ScannerFinding,
  ScannerSequenceSnapshot,
} from './black-gap';

const FONT_PARAM_RE = /font(?:\s*family|\s*name)?$/i;

function scanUnrenderedFonts(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
  installedLower: ReadonlySet<string>,
  breadcrumbPrefix: readonly string[],
  visited: ReadonlySet<string>,
  checkRange: boolean,
  out: ScannerFinding[],
): void {
  const nextVisited = new Set(visited);
  nextVisited.add(snapshot.sequence.sequenceId);

  for (const track of snapshot.videoTracks) {
    for (const clip of track.clips) {
      if (clip.disabled) continue;
      const start = parseTicks(clip.startTicks);
      const end = parseTicks(clip.endTicks);
      if (checkRange && (end <= ctx.range.start || start >= ctx.range.end)) continue;

      if (clip.isMogrt && clip.components) {
        for (const comp of clip.components) {
          for (const param of comp.params) {
            if (!FONT_PARAM_RE.test(param.displayName.trim())) continue;
            if (typeof param.value !== 'string') continue;
            const family = param.value.trim();
            if (!family) continue;

            if (!installedLower.has(family.toLowerCase())) {
              out.push({
                key: `unrendered-mogrt-fonts:${snapshot.sequence.sequenceId}:${clip.ref.nodeId}:${family.toLowerCase()}`,
                checkId: 'unrendered-mogrt-fonts',
                severity: 'warning',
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
                message: `MOGRT "${clip.name}" references font "${family}" which is not installed`,
                meta: { fontFamily: family, paramName: param.displayName },
              });
            }
          }
        }
      }

      if (clip.isSequence && clip.nestedSequenceId && ctx.nestedSnapshots) {
        const nested = ctx.nestedSnapshots[clip.nestedSequenceId];
        if (nested && !nextVisited.has(nested.sequence.sequenceId)) {
          scanUnrenderedFonts(
            nested,
            ctx,
            installedLower,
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

export function checkUnrenderedMogrtFonts(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  if (!ctx.installedFonts) return [];
  const installedLower = new Set<string>();
  for (const f of ctx.installedFonts) {
    installedLower.add(f.trim().toLowerCase());
  }
  const out: ScannerFinding[] = [];
  scanUnrenderedFonts(snapshot, ctx, installedLower, [], new Set(), true, out);
  return out;
}
