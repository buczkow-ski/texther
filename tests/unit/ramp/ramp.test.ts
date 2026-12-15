// spec: FEATURES §16.1-§16.3, PLAN Phase 11
import { describe, expect, it } from 'vitest';
import {
  evaluateSpeedAt,
  integrateSourceConsumption,
  speedProfileToRemapKeys,
  splitProfileAtCut,
} from '../../../src/core/ramp/compute';
import {
  buildCustomRampProfile,
  buildRampProfile,
  RAMP_PRESET_IDS,
} from '../../../src/core/ramp/presets';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';

describe('FEATURES §16 Speed Ramping presets & computation', () => {
  const fps25 = STANDARD_FRAME_RATES['25']!;

  it('integrates every built-in preset to expected source consumption and produces monotonic frame-snapped keys', () => {
    const clip = { startSec: 0, endSec: 4, srcInSec: 1, isNest: true };

    for (const presetId of RAMP_PRESET_IDS) {
      const profile = buildRampProfile(presetId, {
        anchorSec: 2,
        rangeEndSec: 3.6,
        intensity: 1,
        durationScale: 1,
      });

      const expectedConsumed = integrateSourceConsumption(profile, clip.startSec, clip.endSec);
      const res = speedProfileToRemapKeys(profile, clip, fps25, 30);

      expect(res.clampedToMedia).toBe(false);
      expect(res.warnings).toEqual([]);
      expect(res.nestSafe).toBe(true);
      expect(res.timelineDurationSec).toBeCloseTo(4, 9);
      expect(res.sourceConsumedSec).toBeCloseTo(expectedConsumed, 2);
      expect(res.keys.length).toBeGreaterThanOrEqual(4);

      // Keys must be strictly increasing in time and monotonically non-decreasing in sourceSec
      for (let i = 1; i < res.keys.length; i++) {
        expect(res.keys[i]!.timeSec).toBeGreaterThan(res.keys[i - 1]!.timeSec);
        expect(res.keys[i]!.sourceSec).toBeGreaterThanOrEqual(res.keys[i - 1]!.sourceSec - 1e-9);
      }

      // Check expected qualitative speed behavior per preset
      if (presetId === 'slow-mo') {
        expect(expectedConsumed).toBeLessThan(4);
      } else if (presetId === 'speed-up' || presetId === 'burst') {
        expect(expectedConsumed).toBeGreaterThan(4);
      } else if (presetId === 'slow-down') {
        expect(expectedConsumed).toBeLessThan(4);
      }
    }
  });

  it('scales speed deviation by intensity and duration by durationScale', () => {
    const mild = buildRampProfile('burst', { anchorSec: 2, intensity: 0.5, durationScale: 1 });
    const strong = buildRampProfile('burst', { anchorSec: 2, intensity: 2.0, durationScale: 2 });

    expect(evaluateSpeedAt(mild, 2)).toBeCloseTo(300, 6); // 100 + (500-100)*0.5
    expect(evaluateSpeedAt(strong, 2)).toBeCloseTo(900, 6); // 100 + (500-100)*2.0
    expect(strong.segments[0]!.startSec).toBeCloseTo(2 - 0.3, 9);
  });

  it('clamps and emits a warning when available source media runs short', () => {
    const profile = buildRampProfile('speed-up', { anchorSec: 0.5, rangeEndSec: 3.5, intensity: 1.5 });
    const clip = { startSec: 0, endSec: 4, srcInSec: 0 };
    // Source media is only 4.5s long, while speed-up needs > 7s
    const res = speedProfileToRemapKeys(profile, clip, fps25, 4.5);

    expect(res.clampedToMedia).toBe(true);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.sourceConsumedSec).toBeLessThanOrEqual(4.5 + 1e-3);
    expect(res.timelineDurationSec).toBeCloseTo(4, 9);
  });

  it('splits "at-cut" profile cleanly across outgoing and incoming clips', () => {
    // Hit preset has pre-anchor ramp/hold [a-0.5, a] at 300% and post-anchor [a, a+0.8] at 25%
    const cutSec = 5.0;
    const profile = buildRampProfile('hit', { anchorSec: cutSec });
    const outgoingClip = { startSec: 3.0, endSec: cutSec, srcInSec: 0 };
    const incomingClip = { startSec: cutSec, endSec: 7.0, srcInSec: 0 };

    const split = splitProfileAtCut(profile, cutSec, outgoingClip, incomingClip, fps25, 20, 20);

    // Outgoing clip speeds up before cut => consumes > 2.0s of source in 2.0s timeline
    expect(split.outgoing.sourceConsumedSec).toBeGreaterThan(2.0);
    expect(split.outgoing.keys[split.outgoing.keys.length - 1]!.timeSec).toBeCloseTo(cutSec, 6);

    // Incoming clip slows down after cut => consumes < 2.0s of source in 2.0s timeline
    expect(split.incoming.sourceConsumedSec).toBeLessThan(2.0);
    expect(split.incoming.keys[0]!.timeSec).toBeCloseTo(cutSec, 6);
  });

  it('builds and validates custom ramp presets', () => {
    const valid = buildCustomRampProfile(
      {
        id: 'custom-1',
        name: 'Double Hit',
        points: [
          { t: -0.5, speed: 100 },
          { t: 0, speed: 400 },
          { t: 0.5, speed: 50 },
        ],
      },
      { anchorSec: 1.0 },
    );
    expect(valid.ok).toBe(true);

    const invalid = buildCustomRampProfile(
      { id: 'bad', name: 'Bad', points: [{ t: 0, speed: 100 }] },
      { anchorSec: 1.0 },
    );
    expect(invalid.ok).toBe(false);
  });
});
