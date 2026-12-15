// spec: FEATURES §9.2, §9.4, §9.5 (Censor volume-dip 4-key plan, cut & disable fallback, consolidated beep track)
import type { TimeSpanSec } from '../model/ids';
import { dbToPremiereParam } from '../premiere/volume';
import type { FrameRate } from '../time/framerate';
import { formatTicks, secondsToTicks } from '../time/ticks';
import type { CensorHit } from './match';

export const CENSOR_BEEP_TRACK_NAME = 'Texther Censor';

export interface CensorAudioClipRef {
  nodeId: string;
  trackIndex: number;
  startSec: number;
  endSec: number;
  /** Current linear Premiere Volume.Level param (default 0 dB = dbToPremiereParam(0)). */
  currentVolumeParam?: number;
}

export interface CensorAudioTrackInfo {
  index: number;
  name: string;
  locked: boolean;
  clips: readonly { startSec: number; endSec: number }[];
}

export interface VolumeDipKey {
  ticks: string;
  timeSec: number;
  value: number;
  interp: 'linear';
}

export interface ClipVolumeDipPlan {
  clipNodeId: string;
  trackIndex: number;
  keys: VolumeDipKey[];
}

export interface CutDisablePlan {
  trackIndex: number;
  razorTicks: string[];
  disableRanges: TimeSpanSec[];
  /** True when `trackItemDisabled === false` and fallback mutes via volume −∞ instead. */
  fallbackMuteByVolume: boolean;
}

export interface BeepClipPlacement {
  trackIndex: number;
  startSec: number;
  endSec: number;
  startTicks: string;
  endTicks: string;
  durationSec: number;
  loopCount: number;
}

export interface CensorApplyOptions {
  method: 'volume-dip' | 'cut-disable';
  sound: 'beep' | 'custom-sfx' | 'silence';
  paddingMs?: number; // default 40
  rampMs?: number; // default 10
  dipLevelDb?: number; // default -Infinity (-inf -> 0) or -40 dB
  customSfxDurationSec?: number; // if custom-sfx is shorter than hit, looped
  trackItemDisabledCap?: boolean; // default true; false triggers volume -inf fallback
  frameRate: FrameRate;
  audioClips: readonly CensorAudioClipRef[];
  audioTracks: readonly CensorAudioTrackInfo[];
  rememberedBeepTrackIndex?: number;
}

export interface CensorApplyPlan {
  spans: TimeSpanSec[];
  volumeDips: ClipVolumeDipPlan[];
  cutDisables: CutDisablePlan[];
  beepTrackIndex: number | null;
  needsNewBeepTrack: boolean;
  beepTrackName: string;
  beeps: BeepClipPlacement[];
}

function mergeSpans(spans: TimeSpanSec[], minGapSec: number): TimeSpanSec[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: TimeSpanSec[] = [{ ...sorted[0]! }];
  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i]!;
    const prev = out[out.length - 1]!;
    if (curr.start - prev.end <= minGapSec + 1e-9) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      out.push({ ...curr });
    }
  }
  return out;
}

function selectBeepTrack(
  tracks: readonly CensorAudioTrackInfo[],
  spans: readonly TimeSpanSec[],
  rememberedTrackIndex?: number,
): { trackIndex: number; needsNewTrack: boolean } {
  // 1. Check remembered track or track named "Texther Censor"
  const byName = tracks.find((t) => !t.locked && t.name === CENSOR_BEEP_TRACK_NAME);
  if (byName) {
    return { trackIndex: byName.index, needsNewTrack: false };
  }
  if (rememberedTrackIndex !== undefined) {
    const rem = tracks.find((t) => !t.locked && t.index === rememberedTrackIndex);
    if (rem) {
      return { trackIndex: rem.index, needsNewTrack: false };
    }
  }

  // 2. Lowest unlocked audio track completely free over all hit spans
  const sorted = [...tracks].sort((a, b) => a.index - b.index);
  for (const tr of sorted) {
    if (tr.locked) continue;
    const conflict = spans.some((sp) =>
      tr.clips.some((c) => c.startSec < sp.end && c.endSec > sp.start),
    );
    if (!conflict) {
      return { trackIndex: tr.index, needsNewTrack: false };
    }
  }

  // 3. Otherwise add a new audio track
  const nextIndex = sorted.length > 0 ? (sorted[sorted.length - 1]?.index ?? -1) + 1 : 0;
  return { trackIndex: nextIndex, needsNewTrack: true };
}

export function planCensorApply(
  hits: readonly CensorHit[],
  opts: CensorApplyOptions,
): CensorApplyPlan {
  if (hits.length === 0) {
    return {
      spans: [],
      volumeDips: [],
      cutDisables: [],
      beepTrackIndex: null,
      needsNewBeepTrack: false,
      beepTrackName: CENSOR_BEEP_TRACK_NAME,
      beeps: [],
    };
  }

  const paddingSec = Math.max(0, opts.paddingMs ?? 40) * 0.001;
  const rampSec = Math.max(0.001, (opts.rampMs ?? 10) * 0.001);
  const dipDb = opts.dipLevelDb ?? -Infinity;
  const dipParam = dbToPremiereParam(dipDb);
  const defaultUnity = dbToPremiereParam(0);
  const canDisable = opts.trackItemDisabledCap ?? true;

  // Pad hits and merge any closer than 2 * rampSec (FEATURES §9.5)
  const padded: TimeSpanSec[] = hits.map((h) => ({
    start: Math.max(0, h.start - paddingSec),
    end: h.end + paddingSec,
  }));
  const spans = mergeSpans(padded, 2 * rampSec);

  const volumeDips: ClipVolumeDipPlan[] = [];
  const cutDisables: CutDisablePlan[] = [];

  if (opts.method === 'volume-dip') {
    for (const clip of opts.audioClips) {
      const keys: VolumeDipKey[] = [];
      const normalVal = clip.currentVolumeParam ?? defaultUnity;

      for (const sp of spans) {
        // Overlap check
        if (sp.end <= clip.startSec || sp.start >= clip.endSec) continue;
        const hitStart = Math.max(clip.startSec, sp.start);
        const hitEnd = Math.min(clip.endSec, sp.end);
        const rampInStart = Math.max(clip.startSec, hitStart - rampSec);
        const rampOutEnd = Math.min(clip.endSec, hitEnd + rampSec);

        // 4 keys per hit (FEATURES §9.4)
        const fourPoints: [number, number][] = [
          [rampInStart, normalVal],
          [hitStart, dipParam],
          [hitEnd, dipParam],
          [rampOutEnd, normalVal],
        ];
        for (const [t, val] of fourPoints) {
          keys.push({
            timeSec: t,
            ticks: formatTicks(secondsToTicks(t)),
            value: val,
            interp: 'linear',
          });
        }
      }

      if (keys.length > 0) {
        volumeDips.push({
          clipNodeId: clip.nodeId,
          trackIndex: clip.trackIndex,
          keys,
        });
      }
    }
  } else {
    // Cut & disable (or mute fallback when trackItemDisabled === false)
    const byTrack = new Map<number, { razors: Set<string>; ranges: TimeSpanSec[] }>();
    for (const clip of opts.audioClips) {
      for (const sp of spans) {
        if (sp.end <= clip.startSec || sp.start >= clip.endSec) continue;
        const cutStart = Math.max(clip.startSec, sp.start);
        const cutEnd = Math.min(clip.endSec, sp.end);
        let entry = byTrack.get(clip.trackIndex);
        if (!entry) {
          entry = { razors: new Set(), ranges: [] };
          byTrack.set(clip.trackIndex, entry);
        }
        if (cutStart > clip.startSec) {
          entry.razors.add(formatTicks(secondsToTicks(cutStart, opts.frameRate, 'nearest')));
        }
        if (cutEnd < clip.endSec) {
          entry.razors.add(formatTicks(secondsToTicks(cutEnd, opts.frameRate, 'nearest')));
        }
        entry.ranges.push({ start: cutStart, end: cutEnd });
      }
    }

    for (const [trackIndex, entry] of [...byTrack.entries()].sort((a, b) => a[0] - b[0])) {
      cutDisables.push({
        trackIndex,
        razorTicks: [...entry.razors].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0)),
        disableRanges: mergeSpans(entry.ranges, 1e-6),
        fallbackMuteByVolume: !canDisable,
      });
    }
  }

  let beepTrackIndex: number | null = null;
  let needsNewBeepTrack = false;
  const beeps: BeepClipPlacement[] = [];

  if (opts.sound !== 'silence') {
    const selected = selectBeepTrack(opts.audioTracks, spans, opts.rememberedBeepTrackIndex);
    beepTrackIndex = selected.trackIndex;
    needsNewBeepTrack = selected.needsNewTrack;

    const sfxDur =
      opts.sound === 'custom-sfx' && opts.customSfxDurationSec && opts.customSfxDurationSec > 0
        ? opts.customSfxDurationSec
        : null;

    for (const sp of spans) {
      const durationSec = sp.end - sp.start;
      const loopCount = sfxDur ? Math.max(1, Math.ceil(durationSec / sfxDur)) : 1;
      beeps.push({
        trackIndex: beepTrackIndex,
        startSec: sp.start,
        endSec: sp.end,
        startTicks: formatTicks(secondsToTicks(sp.start, opts.frameRate, 'nearest')),
        endTicks: formatTicks(secondsToTicks(sp.end, opts.frameRate, 'nearest')),
        durationSec,
        loopCount,
      });
    }
  }

  return {
    spans,
    volumeDips,
    cutDisables,
    beepTrackIndex,
    needsNewBeepTrack,
    beepTrackName: CENSOR_BEEP_TRACK_NAME,
    beeps,
  };
}
