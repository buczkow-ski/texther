// spec: FEATURES §13.1 (Scanner checks: duplicate-footage & duplicate-music)
import { parseTicks, ticksToSeconds, TICKS_PER_SECOND } from '../../time/ticks';
import { overlapTicks } from '../intervals';
import type {
  ScannerCheckContext,
  ScannerClipSnapshot,
  ScannerFinding,
  ScannerSequenceSnapshot,
} from './black-gap';

const MUSIC_HINT_RE = /(?:music|bgm|soundtrack|score|track[_-]|muzyka)/i;

function mediaIdentityKey(
  clip: ScannerClipSnapshot,
  contentHashes?: Readonly<Record<string, string>>,
): string | null {
  if (clip.mediaPath) {
    const hash = contentHashes?.[clip.mediaPath];
    if (hash) return `hash:${hash}`;
    return `path:${clip.mediaPath.replace(/\\/g, '/').toLowerCase()}`;
  }
  if (clip.projectItemNodeId) {
    return `node:${clip.projectItemNodeId}`;
  }
  return null;
}

export function checkDuplicateFootage(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  interface VideoClipEntry {
    clip: ScannerClipSnapshot;
    trackName: string;
    start: bigint;
    end: bigint;
    srcIn: bigint;
    srcOut: bigint;
  }

  const byMedia = new Map<string, VideoClipEntry[]>();

  for (const track of snapshot.videoTracks) {
    for (const clip of track.clips) {
      if (clip.disabled || clip.isSequence || clip.isMogrt || clip.isAdjustmentLayer) continue;
      const start = parseTicks(clip.startTicks);
      const end = parseTicks(clip.endTicks);
      if (end <= ctx.range.start || start >= ctx.range.end) continue;
      const key = mediaIdentityKey(clip, ctx.contentHashes);
      if (!key) continue;

      const srcIn = parseTicks(clip.inTicks);
      const srcOut = parseTicks(clip.outTicks);
      if (srcOut <= srcIn) continue;

      const list = byMedia.get(key);
      const entry: VideoClipEntry = { clip, trackName: track.name, start, end, srcIn, srcOut };
      if (list) list.push(entry);
      else byMedia.set(key, [entry]);
    }
  }

  const findings: ScannerFinding[] = [];
  const minOverlapTicks = TICKS_PER_SECOND; // 1 s (FEATURES §13.1)

  for (const [mediaKey, entries] of byMedia.entries()) {
    if (entries.length < 2) continue;
    const reportedPairs = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i]!;
        const b = entries[j]!;
        // Must be different timeline placements
        if (a.start === b.start && a.end === b.end) continue;
        const ov = overlapTicks({ start: a.srcIn, end: a.srcOut }, { start: b.srcIn, end: b.srcOut });
        if (ov >= minOverlapTicks) {
          const pairId = [a.clip.ref.nodeId, b.clip.ref.nodeId].sort().join('|');
          if (reportedPairs.has(pairId)) continue;
          reportedPairs.add(pairId);

          const overlapSec = ticksToSeconds(ov);
          findings.push({
            key: `duplicate-footage:${snapshot.sequence.sequenceId}:${pairId}`,
            checkId: 'duplicate-footage',
            severity: 'info',
            sequenceId: snapshot.sequence.sequenceId,
            sequenceName: snapshot.sequence.name,
            breadcrumb: [snapshot.sequence.name, b.trackName],
            trackName: b.trackName,
            clipNodeId: b.clip.ref.nodeId,
            clipName: b.clip.name,
            startTicks: b.clip.startTicks,
            endTicks: b.clip.endTicks,
            startSec: ticksToSeconds(b.start),
            endSec: ticksToSeconds(b.end),
            message: `Duplicate footage "${b.clip.name}" overlaps ${overlapSec.toFixed(1)}s of source media with clip at ${ticksToSeconds(a.start).toFixed(1)}s`,
            fixAction: 'jump-each',
            meta: {
              mediaKey,
              otherClipNodeId: a.clip.ref.nodeId,
              otherStartSec: ticksToSeconds(a.start),
              overlapSec,
            },
          });
        }
      }
    }
  }

  return findings;
}

export function checkDuplicateMusic(
  snapshot: ScannerSequenceSnapshot,
  ctx: ScannerCheckContext,
): ScannerFinding[] {
  const minMusicSec = ctx.minMusicDurationSec ?? 30;
  interface AudioClipEntry {
    clip: ScannerClipSnapshot;
    trackName: string;
    start: bigint;
    end: bigint;
    durationSec: number;
  }

  const byMedia = new Map<string, AudioClipEntry[]>();

  for (const track of snapshot.audioTracks) {
    for (const clip of track.clips) {
      if (clip.disabled) continue;
      const start = parseTicks(clip.startTicks);
      const end = parseTicks(clip.endTicks);
      if (end <= ctx.range.start || start >= ctx.range.end) continue;
      const key = mediaIdentityKey(clip, ctx.contentHashes);
      if (!key) continue;

      const durationSec = ticksToSeconds(end - start);
      const list = byMedia.get(key);
      const entry: AudioClipEntry = { clip, trackName: track.name, start, end, durationSec };
      if (list) list.push(entry);
      else byMedia.set(key, [entry]);
    }
  }

  const findings: ScannerFinding[] = [];
  for (const [mediaKey, entries] of byMedia.entries()) {
    if (entries.length < 2) continue;

    const looksLikeMusic = entries.some(
      (e) =>
        e.durationSec >= minMusicSec ||
        MUSIC_HINT_RE.test(e.clip.mediaPath ?? '') ||
        MUSIC_HINT_RE.test(e.clip.name),
    );
    if (!looksLikeMusic) continue;

    const sorted = [...entries].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    const first = sorted[0]!;
    const second = sorted[1]!;

    findings.push({
      key: `duplicate-music:${snapshot.sequence.sequenceId}:${mediaKey}`,
      checkId: 'duplicate-music',
      severity: 'info',
      sequenceId: snapshot.sequence.sequenceId,
      sequenceName: snapshot.sequence.name,
      breadcrumb: [snapshot.sequence.name, second.trackName],
      trackName: second.trackName,
      clipNodeId: second.clip.ref.nodeId,
      clipName: second.clip.name,
      startTicks: second.clip.startTicks,
      endTicks: second.clip.endTicks,
      startSec: ticksToSeconds(second.start),
      endSec: ticksToSeconds(second.end),
      message: `Music track "${first.clip.name}" is used ${entries.length} times on audio tracks`,
      fixAction: 'jump',
      meta: {
        mediaKey,
        occurrences: entries.length,
        clipNodeIds: sorted.map((e) => e.clip.ref.nodeId),
      },
    });
  }

  return findings;
}
