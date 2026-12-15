// spec: PLAN Phase 1, ARCHITECTURE §3.4, §9
import { describe, expect, it } from 'vitest';
import {
  isMotionComponent,
  isTransformComponent,
  isVectorMotionComponent,
  resolveEffectMatchName,
} from '../../../src/core/premiere/effect-names';
import { codeToInterp, interpToCode } from '../../../src/core/premiere/interp';
import { normBoxToTransform, normToPixel, pixelToNorm } from '../../../src/core/premiere/param-space';
import {
  dbToLinearGain,
  dbToPremiereParam,
  linearGainToDb,
  premiereParamToDb,
} from '../../../src/core/premiere/volume';
import { formatCurrency, formatDate, formatDuration } from '../../../src/core/util/format';
import { computeProjectKey, sha1Hex } from '../../../src/core/util/hash-sha1';
import { createLogger } from '../../../src/core/util/log';
import { createFakeClock } from '../../../src/core/util/prng';

describe('Premiere helpers and core utilities', () => {
  it('maps localized effect names to matchNames', () => {
    expect(resolveEffectMatchName('Ruch')).toBe('AE.ADBE Motion');
    expect(resolveEffectMatchName('Przekształć')).toBe('AE.ADBE Geometry2');
    expect(isMotionComponent('AE.ADBE Motion', 'Motion')).toBe(true);
    expect(isVectorMotionComponent('', 'Ruch wektorowy')).toBe(true);
    expect(isTransformComponent('AE.ADBE Geometry2', 'Transform')).toBe(true);
  });

  it('converts volume dB <-> linear gain <-> Premiere param', () => {
    expect(dbToLinearGain(0)).toBeCloseTo(1, 6);
    expect(linearGainToDb(1)).toBeCloseTo(0, 6);
    expect(dbToPremiereParam(-96)).toBe(0);
    expect(premiereParamToDb(dbToPremiereParam(0))).toBeCloseTo(0, 5);
    expect(premiereParamToDb(dbToPremiereParam(-12))).toBeCloseTo(-12, 5);
    expect(premiereParamToDb(1)).toBeCloseTo(15, 5);
  });

  it('maps pixel/norm coordinates and box transforms', () => {
    const norm = pixelToNorm({ x: 960, y: 540 }, { width: 1920, height: 1080 });
    expect(norm).toEqual([0.5, 0.5]);
    expect(normToPixel(norm, { width: 1920, height: 1080 })).toEqual({ x: 960, y: 540 });
    const tr = normBoxToTransform({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    expect(tr.scalePct).toBeCloseTo(200, 6);
    expect(tr.positionNorm[0]).toBeCloseTo(0.5, 6);
    expect(tr.positionNorm[1]).toBeCloseTo(0.5, 6);
  });

  it('maps interpolation constants', () => {
    expect(interpToCode('hold')).toBe(4);
    expect(codeToInterp(5)).toBe('bezier');
    expect(codeToInterp(999)).toBe('linear');
  });

  it('computes RFC 3174 SHA-1 and Windows-normalized projectKey', () => {
    expect(sha1Hex('abc')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(computeProjectKey('C:\\Projects\\Edit.prproj', true)).toBe(
      computeProjectKey('c:/projects/edit.prproj', true),
    );
    expect(computeProjectKey('C:\\Projects\\Edit.prproj', true).length).toBe(16);
  });

  it('redacts sensitive fields in Logger unless verbose is enabled', () => {
    const clock = createFakeClock();
    const logger = createLogger({ clock, verbose: false });
    logger.info('transcribe', 'done', { transcript: 'secret words', token: 'abc123', count: 5 });
    const entry = logger.entries(1)[0]!;
    expect(entry.meta?.['transcript']).toBe('[REDACTED]');
    expect(entry.meta?.['token']).toBe('[REDACTED]');
    expect(entry.meta?.['count']).toBe(5);
  });

  it('formats Polish numbers, currency, durations, and dates', () => {
    const plCur = formatCurrency(1234.56, 'PLN', 'pl-PL');
    expect(plCur).toContain('1');
    expect(plCur).toContain('234,56');
    expect(plCur.toLowerCase()).toContain('zł');
    expect(formatDuration(3720, 'pl-PL')).toBe('1 godz. 2 min');
    expect(formatDate(new Date(2026, 11, 2), 'pl-PL')).toBe('02.12.2026');
  });
});
