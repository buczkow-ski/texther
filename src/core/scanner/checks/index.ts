// spec: FEATURES §13.1 (Scanner check registry & runner)
import { parseTicks } from '../../time/ticks';
import {
  checkBlackGaps,
  type ScannerCheckContext,
  type ScannerCheckId,
  type ScannerFinding,
  type ScannerSequenceSnapshot,
  type ScannerSeverity,
} from './black-gap';
import { checkBleedThrough } from './bleed-through';
import { checkDisabledClips } from './disabled-clips';
import { checkDuplicateFootage, checkDuplicateMusic } from './duplicates';
import { checkMorphCutUnanalyzed } from './morphcut-unanalyzed';
import { checkOfflineClips } from './offline';
import { checkUnrenderedMogrtFonts } from './unrendered-fonts';
import { checkWarpUnanalyzed } from './warp-unanalyzed';

export type {
  ScannerCheckContext,
  ScannerCheckId,
  ScannerClipRef,
  ScannerClipSnapshot,
  ScannerComponentInfo,
  ScannerFinding,
  ScannerParamInfo,
  ScannerSequenceSnapshot,
  ScannerSeverity,
  ScannerTrackSnapshot,
  ScannerTransitionInfo,
} from './black-gap';

export const ALL_SCANNER_CHECK_IDS: readonly ScannerCheckId[] = [
  'black-gap',
  'bleed-through',
  'warp-unanalyzed',
  'morphcut-unanalyzed',
  'offline',
  'duplicate-footage',
  'duplicate-music',
  'disabled-clips',
  'unrendered-mogrt-fonts',
] as const;

export type ScannerCheckFn = (
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
) => ScannerFinding[];

export const SCANNER_CHECKS: Readonly<Record<ScannerCheckId, ScannerCheckFn>> = {
  'black-gap': checkBlackGaps,
  'bleed-through': checkBleedThrough,
  'warp-unanalyzed': checkWarpUnanalyzed,
  'morphcut-unanalyzed': checkMorphCutUnanalyzed,
  offline: checkOfflineClips,
  'duplicate-footage': checkDuplicateFootage,
  'duplicate-music': checkDuplicateMusic,
  'disabled-clips': checkDisabledClips,
  'unrendered-mogrt-fonts': checkUnrenderedMogrtFonts,
};

export interface RunScannerOptions {
  enabledChecks?: readonly ScannerCheckId[];
  range?: { startTicks: string; endTicks: string };
  nestedSnapshots?: Readonly<Record<string, ScannerSequenceSnapshot>>;
  maxBleedFrames?: number;
  minMusicDurationSec?: number;
  installedFonts?: ReadonlySet<string>;
  contentHashes?: Readonly<Record<string, string>>;
  bannerDetections?: Readonly<Record<string, { detected: boolean; confidence: number }>>;
}

const SEVERITY_ORDER: Readonly<Record<ScannerSeverity, number>> = {
  error: 0,
  warning: 1,
  info: 2,
};

export function runScanner(
  snapshot: ScannerSequenceSnapshot,
  opts: RunScannerOptions = {},
): ScannerFinding[] {
  const start = opts.range ? parseTicks(opts.range.startTicks) : parseTicks(snapshot.sequence.zeroPointTicks || '0');
  const end = opts.range ? parseTicks(opts.range.endTicks) : parseTicks(snapshot.sequence.endTicks || snapshot.sequence.durationTicks);

  const ctx: ScannerCheckContext = {
    range: { start, end },
    ...(opts.nestedSnapshots !== undefined ? { nestedSnapshots: opts.nestedSnapshots } : {}),
    ...(opts.maxBleedFrames !== undefined ? { maxBleedFrames: opts.maxBleedFrames } : {}),
    ...(opts.minMusicDurationSec !== undefined ? { minMusicDurationSec: opts.minMusicDurationSec } : {}),
    ...(opts.installedFonts !== undefined ? { installedFonts: opts.installedFonts } : {}),
    ...(opts.contentHashes !== undefined ? { contentHashes: opts.contentHashes } : {}),
    ...(opts.bannerDetections !== undefined ? { bannerDetections: opts.bannerDetections } : {}),
  };

  const checksToRun = opts.enabledChecks ?? ALL_SCANNER_CHECK_IDS;
  const allFindings: ScannerFinding[] = [];

  for (const checkId of checksToRun) {
    const fn = SCANNER_CHECKS[checkId];
    if (fn) {
      allFindings.push(...fn(snapshot, ctx));
    }
  }

  allFindings.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.startSec !== b.startSec) return a.startSec - b.startSec;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  return allFindings;
}
