// spec: FEATURES §13, PLAN Phase 10 (Scanner: qa-problems vs podcast-2cam, all 9 checks, nests, reports)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_SCANNER_CHECK_IDS,
  runScanner,
  type ScannerClipSnapshot,
  type ScannerSequenceSnapshot,
  type ScannerTrackSnapshot,
} from '../../../src/core/scanner/checks/index';
import {
  buildScannerReport,
  formatScannerReportJson,
  formatScannerReportMarkdown,
} from '../../../src/core/scanner/report';
import { frameRateFromTimebase, frameRateToWire } from '../../../src/core/time/framerate';
import { TICKS_PER_SECOND } from '../../../src/core/time/ticks';

const ROOT = resolve(__dirname, '..', '..', '..');

interface RawScenarioClip {
  nodeId: string;
  name: string;
  startTicks: string;
  endTicks: string;
  inTicks?: string;
  outTicks?: string;
  disabled?: boolean;
  selected?: boolean;
  mediaPath?: string | null;
  projectItemNodeId?: string | null;
  isSequence?: boolean;
  nestedSequenceId?: string;
  isMogrt?: boolean;
  offline?: boolean;
  components?: { displayName: string; matchName: string; params: { displayName: string; value?: unknown }[] }[];
}

interface RawScenarioSequence {
  sequenceId: string;
  name: string;
  timebase: string;
  width: number;
  height: number;
  audioSampleRate?: number;
  playheadTicks?: string;
  inTicks?: string;
  outTicks?: string;
  videoTracks: { name: string; muted?: boolean; locked?: boolean; clips: RawScenarioClip[] }[];
  audioTracks: { name: string; muted?: boolean; locked?: boolean; clips: RawScenarioClip[] }[];
}

interface RawScenarioFile {
  activeSequenceId: string;
  sequences: RawScenarioSequence[];
}

function scenarioSequenceToSnapshot(
  raw: RawScenarioSequence,
  useTimelineSourceOffsets = false,
): ScannerSequenceSnapshot {
  const rate = frameRateFromTimebase(raw.timebase, false);
  let maxEnd = 0n;

  const mapTracks = (
    rawTracks: RawScenarioSequence['videoTracks'],
    trackType: 'video' | 'audio',
  ): ScannerTrackSnapshot[] =>
    rawTracks.map((tr, ti) => ({
      index: ti,
      name: tr.name,
      muted: Boolean(tr.muted),
      locked: Boolean(tr.locked),
      clips: tr.clips.map((c, ci): ScannerClipSnapshot => {
        const s = BigInt(c.startTicks);
        const e = BigInt(c.endTicks);
        if (e > maxEnd) maxEnd = e;
        const inTicks = c.inTicks ?? (useTimelineSourceOffsets ? c.startTicks : '0');
        const outTicks = c.outTicks ?? (useTimelineSourceOffsets ? c.endTicks : String(e - s));
        return {
          ref: { sequenceId: raw.sequenceId, trackType, trackIndex: ti, clipIndex: ci, nodeId: c.nodeId },
          name: c.name,
          startTicks: c.startTicks,
          endTicks: c.endTicks,
          inTicks,
          outTicks,
          speed: 1,
          reversed: false,
          disabled: Boolean(c.disabled),
          selected: Boolean(c.selected),
          mediaPath: c.mediaPath ?? null,
          projectItemNodeId: c.projectItemNodeId ?? null,
          isSequence: Boolean(c.isSequence),
          ...(c.nestedSequenceId ? { nestedSequenceId: c.nestedSequenceId } : {}),
          isMogrt: Boolean(c.isMogrt),
          isAdjustmentLayer: false,
          offline: Boolean(c.offline),
          mediaType: trackType === 'audio' ? 'audio' : c.isSequence ? 'sequence' : 'video',
          ...(c.components
            ? {
                components: c.components.map((comp, compIdx) => ({
                  index: compIdx,
                  displayName: comp.displayName,
                  matchName: comp.matchName,
                  params: comp.params.map((p, pi) => ({
                    index: pi,
                    displayName: p.displayName,
                    timeVarying: false,
                    ...(typeof p.value === 'string' || typeof p.value === 'number' || typeof p.value === 'boolean'
                      ? { value: p.value }
                      : {}),
                  })),
                })),
              }
            : {}),
        };
      }),
    }));

  const videoTracks = mapTracks(raw.videoTracks, 'video');
  const audioTracks = mapTracks(raw.audioTracks, 'audio');

  return {
    sequence: {
      sequenceId: raw.sequenceId,
      name: raw.name,
      durationTicks: maxEnd.toString(),
      fps: rate.fps,
      width: raw.width,
      height: raw.height,
      isActive: true,
      frameRate: frameRateToWire(rate),
      pixelAspect: 1,
      audioSampleRate: raw.audioSampleRate ?? 48000,
      zeroPointTicks: '0',
      endTicks: maxEnd.toString(),
    },
    videoTracks,
    audioTracks,
    playheadTicks: raw.playheadTicks ?? '0',
    inOut: {
      in: raw.inTicks ?? '0',
      out: raw.outTicks ?? maxEnd.toString(),
      isSet: Boolean(raw.inTicks || raw.outTicks),
    },
  };
}

function loadScenario(name: string, useTimelineSourceOffsets = false): {
  main: ScannerSequenceSnapshot;
  nested: Record<string, ScannerSequenceSnapshot>;
} {
  const filePath = resolve(ROOT, 'src', 'bridge', 'mock', 'scenarios', `${name}.json`);
  const raw = JSON.parse(readFileSync(filePath, 'utf8')) as RawScenarioFile;
  const mainRaw = raw.sequences.find((s) => s.sequenceId === raw.activeSequenceId)!;
  const main = scenarioSequenceToSnapshot(mainRaw, useTimelineSourceOffsets);
  const nested: Record<string, ScannerSequenceSnapshot> = {};
  for (const seq of raw.sequences) {
    if (seq.sequenceId !== mainRaw.sequenceId) {
      nested[seq.sequenceId] = scenarioSequenceToSnapshot(seq, useTimelineSourceOffsets);
    }
  }
  return { main, nested };
}

describe('FEATURES §13 — Scanner QA checks on qa-problems vs podcast-2cam', () => {
  it('registers all 9 check IDs from FEATURES §13.1', () => {
    expect(ALL_SCANNER_CHECK_IDS).toEqual([
      'black-gap',
      'bleed-through',
      'warp-unanalyzed',
      'morphcut-unanalyzed',
      'offline',
      'duplicate-footage',
      'duplicate-music',
      'disabled-clips',
      'unrendered-mogrt-fonts',
    ]);
  });

  it('detects every planted problem in qa-problems (including Warp Stabilizer inside NestedWarp)', () => {
    const { main, nested } = loadScenario('qa-problems');
    const findings = runScanner(main, { nestedSnapshots: nested });
    const ids = new Set(findings.map((f) => f.checkId));

    expect(ids.has('black-gap')).toBe(true);
    expect(ids.has('bleed-through')).toBe(true);
    expect(ids.has('offline')).toBe(true);
    expect(ids.has('warp-unanalyzed')).toBe(true);
    expect(ids.has('duplicate-footage')).toBe(true);
    expect(ids.has('duplicate-music')).toBe(true);

    // Verify nested breadcrumb for Warp Stabilizer inside NestedWarp
    const warp = findings.find((f) => f.checkId === 'warp-unanalyzed');
    expect(warp?.sequenceId).toBe('seq-qa-nest');
    expect(warp?.breadcrumb).toEqual(['QA Main', 'NestedWarp', 'V1']);
    expect(warp?.severity).toBe('warning');

    // Banner detection upgrades warp-unanalyzed severity to error
    const withBanner = runScanner(main, {
      nestedSnapshots: nested,
      bannerDetections: { 'qa-nest-c1': { detected: true, confidence: 0.96 } },
    });
    expect(withBanner.find((f) => f.checkId === 'warp-unanalyzed')?.severity).toBe('error');
  });

  it('reports zero false positives on clean podcast-2cam sequence', () => {
    const { main, nested } = loadScenario('podcast-2cam', true);
    const findings = runScanner(main, { nestedSnapshots: nested });
    expect(findings).toEqual([]);
  });

  it('detects morphcut-unanalyzed, disabled-clips, and unrendered-mogrt-fonts and formats Markdown/JSON reports', () => {
    const { main } = loadScenario('podcast-2cam', true);
    const augmented: ScannerSequenceSnapshot = {
      ...main,
      videoTracks: [
        {
          ...main.videoTracks[0]!,
          transitions: [
            {
              name: 'Morph Cut',
              matchName: 'AE.ADBE MorphCut',
              startTicks: String(8n * TICKS_PER_SECOND - 10160640000n),
              endTicks: String(8n * TICKS_PER_SECOND + 10160640000n),
            },
          ],
        },
        {
          index: 1,
          name: 'V2',
          muted: false,
          locked: false,
          clips: [
            {
              ref: { sequenceId: main.sequence.sequenceId, trackType: 'video', trackIndex: 1, clipIndex: 0, nodeId: 'v2-disabled' },
              name: 'OldOverlay.mp4',
              startTicks: '0',
              endTicks: String(2n * TICKS_PER_SECOND),
              inTicks: '0',
              outTicks: String(2n * TICKS_PER_SECOND),
              speed: 1,
              reversed: false,
              disabled: true,
              selected: false,
              mediaPath: '/media/OldOverlay.mp4',
              projectItemNodeId: 'pi-old',
              isSequence: false,
              isMogrt: false,
              isAdjustmentLayer: false,
              offline: false,
              mediaType: 'video',
            },
            {
              ref: { sequenceId: main.sequence.sequenceId, trackType: 'video', trackIndex: 1, clipIndex: 1, nodeId: 'v2-mogrt' },
              name: 'TX Caption · Page 1',
              startTicks: String(3n * TICKS_PER_SECOND),
              endTicks: String(5n * TICKS_PER_SECOND),
              inTicks: '0',
              outTicks: String(2n * TICKS_PER_SECOND),
              speed: 1,
              reversed: false,
              disabled: false,
              selected: false,
              mediaPath: null,
              projectItemNodeId: null,
              isSequence: false,
              isMogrt: true,
              isAdjustmentLayer: false,
              offline: false,
              mediaType: 'graphic',
              components: [
                {
                  index: 0,
                  displayName: 'Essential Graphics',
                  matchName: 'AE.ADBE Text',
                  params: [
                    { index: 0, displayName: 'TX Font Family', timeVarying: false, value: 'MissingBrandFont' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const findings = runScanner(augmented, {
      installedFonts: new Set(['Montserrat', 'Inter', 'Arial']),
    });
    const ids = new Set(findings.map((f) => f.checkId));
    expect(ids.has('morphcut-unanalyzed')).toBe(true);
    expect(ids.has('disabled-clips')).toBe(true);
    expect(ids.has('unrendered-mogrt-fonts')).toBe(true);

    // Dismissing one finding filters it out in report
    const dismissed = new Set([findings[0]!.key]);
    const report = buildScannerReport(augmented, findings, {
      scannedAt: '2026-12-02T12:00:00.000Z',
      dismissed,
    });
    expect(report.counts.dismissed).toBe(1);
    expect(report.counts.total).toBe(findings.length - 1);

    const md = formatScannerReportMarkdown(report, augmented);
    expect(md).toContain('# Texther QA Scan Report');
    expect(md).toContain('| Severity | Check | Timecode | Location | Details |');

    const json = JSON.parse(formatScannerReportJson(report));
    expect(json.format).toBe('texther.scanner-report');
    expect(json.counts.total).toBe(findings.length - 1);
  });
});
