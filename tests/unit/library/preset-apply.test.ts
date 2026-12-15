import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createEmptyLibraryCatalog, validateLibraryCatalog } from '../../../src/core/library/catalog';
import {
  compileLibraryPreset,
  validateLibraryPreset,
  type LibraryPresetContext,
  type LibraryPresetDefinition,
} from '../../../src/core/library/preset-apply';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { secondsToTicks } from '../../../src/core/time/ticks';

const root = resolve(__dirname, '../../../assets/library');
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');
const ticks = (seconds: number) => String(secondsToTicks(seconds));
const context: LibraryPresetContext = {
  clipStartTicks: ticks(2),
  clipEndTicks: ticks(6),
  playheadTicks: ticks(4),
  frameRate: STANDARD_FRAME_RATES['25']!,
  resolveParam: (channel) => ({
    sequenceId: 's',
    trackType: 'video',
    trackIndex: 0,
    clipIndex: 0,
    nodeId: 'n',
    componentIndex: 0,
    matchName: 'AE.ADBE Motion',
    paramIndex: 0,
    displayName: channel,
  }),
  currentValues: { 'motion.scale': 80, 'motion.position': [0.3, 0.7] },
};
const sample: LibraryPresetDefinition = {
  version: 1,
  id: 'sample',
  name: 'Sample',
  durationSec: 0.8,
  mode: 'in',
  requiredEffects: ['AE.ADBE Motion'],
  channels: [
    {
      channel: 'motion.scale',
      keys: [
        { t: 0, v: { mul: 1.5 }, ease: 'easeInOutQuint' },
        { t: 1, v: { mul: 1 } },
      ],
    },
    {
      channel: 'motion.position',
      keys: [
        { t: 0, v: { rel: [0.1, -0.2] }, ease: 'backOut' },
        { t: 1, v: { abs: [0.5, 0.5] } },
      ],
    },
  ],
};

describe('Library preset schema and compiler', () => {
  it('rejects invalid names, scalar/point mismatches, bad timing and unsafe preview tokens', () => {
    expect(validateLibraryPreset(sample).ok).toBe(true);
    for (const override of [
      { version: 2 },
      { mode: 'other' },
      { durationSec: NaN },
      { durationSec: 0 },
      { channels: [] },
      { previewClass: 'style()' },
      { requiredEffects: ['Motion'] },
      { requiredEffects: [] },
      { channels: [sample.channels[0], sample.channels[0]] },
    ]) {
      expect(validateLibraryPreset({ ...sample, ...override }).ok).toBe(false);
    }
    for (const key of [
      { t: -1 },
      { t: 1 },
      { v: { abs: Infinity } },
      { v: { mul: 1, rel: 0 } },
      { v: { abs: [0, 0] } },
      { ease: 'no-such-curve' },
    ]) {
      const ch = sample.channels[0]!;
      expect(
        validateLibraryPreset({
          ...sample,
          channels: [{ ...ch, keys: [{ ...ch.keys[0], ...key }, ch.keys[1]] }],
        }).ok,
      ).toBe(false);
    }
  });
  it('bakes absolute, relative and multiplier values against the clip and preserves direction', () => {
    for (const [mode, from, to] of [
      ['in', 2, 2.8],
      ['out', 5.2, 6],
      ['in-out', 4, 4.8],
      ['transition', 3.6, 4.4],
      ['loop', 2, 6],
    ] as const) {
      const result = compileLibraryPreset({ ...sample, mode }, context);
      expect(result.requiredEffects).toEqual(sample.requiredEffects);
      const [scale, position] = result.ops;
      if (scale?.op !== 'setKeys' || position?.op !== 'setKeys') throw Error(mode);
      expect(scale.clearRange).toEqual([ticks(from), ticks(to)]);
      expect(scale.keys.length).toBeGreaterThan(2);
      expect(scale.keys[0]?.value).toBe(120);
      expect(scale.keys.at(-1)?.value).toBe(80);
      expect(position.keys[0]?.value).toEqual([0.4, 0.7 - 0.2]);
      expect(position.keys.at(-1)?.value).toEqual([0.5, 0.5]);
    }
    expect(compileLibraryPreset(sample, { ...context, resolveParam: () => null }).ops).toEqual([]);
    expect(compileLibraryPreset(sample, { ...context, clipEndTicks: '0' }).ops).toEqual([]);
  });
  it('preserves the phase of a partial last loop even with sparse linear keys', () => {
    const { ops } = compileLibraryPreset(
      {
        ...sample,
        mode: 'loop',
        channels: [
          {
            channel: 'motion.scale',
            keys: [
              { t: 0, v: { abs: 100 } },
              { t: 0.5, v: { abs: 120 } },
              { t: 1, v: { abs: 100 } },
            ],
          },
        ],
      },
      { ...context, clipEndTicks: ticks(3) },
    );
    expect(ops[0]).toMatchObject({
      keys: [
        { ticks: ticks(2), value: 100 },
        { ticks: ticks(2.4), value: 120 },
        { ticks: ticks(2.8), value: 100 },
        { ticks: ticks(3), value: 110 },
      ],
    });
  });
  it('validates SFX metadata without requiring metadata on older items', () => {
    const item = {
      id: 's',
      name: 'Sound',
      category: 'sfx',
      kind: 'sfx',
      tags: [],
      file: 's.wav',
      preview: { poster: 's.svg' },
      durationSec: 1,
      aspect: 'any',
    };
    const check = (meta: unknown) =>
      validateLibraryCatalog({ ...createEmptyLibraryCatalog(), items: [{ ...item, meta }] });
    expect(check(undefined).ok).toBe(true);
    expect(check({ waveformPeaks: [0, 0.8], peakOffsetSec: 0.2 }).ok).toBe(true);
    for (const meta of [
      null,
      { direction: 3 },
      { height: 0 },
      { waveformPeaks: [NaN] },
      { peakOffsetSec: -0.1 },
    ])
      expect(check(meta).ok).toBe(false);
  });
  it('validates every preset and media asset, CSS animation, channel and frame range in catalog.json', () => {
    const catalog = validateLibraryCatalog(JSON.parse(read('catalog.json')));
    if (!catalog.ok) throw Error(catalog.error.join(', '));
    expect(catalog.value.items.filter((i) => i.kind === 'preset')).toHaveLength(27);
    expect(catalog.value.items.filter((i) => i.kind === 'media')).toHaveLength(16);
    const css = readFileSync(resolve(__dirname, '../../../src/panel/modules/library/library.css'), 'utf8');
    for (const item of catalog.value.items) {
      expect(read(item.preview.poster)).toContain('<svg');
      if (item.kind === 'sfx') continue;
      if (item.kind === 'media') {
        const data = readFileSync(resolve(root, item.file));
        expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
        expect([...data.subarray(24, 26)]).toEqual([8, 6]);
        const width = data.readUInt32BE(16);
        expect([width, data.readUInt32BE(20)]).toEqual([item.meta?.width, 1080]);
        const raw = inflateSync(data.subarray(41, 41 + data.readUInt32BE(33)));
        expect(raw.length).toBe((width * 4 + 1) * 1080);
        expect(raw[4]).toBe(0);
        let opaque = false,
          partial = false;
        for (let y = 0; y < 1080 && !(opaque && partial); y++)
          for (let x = 0; x < width; x++) {
            const alpha = raw[y * (width * 4 + 1) + x * 4 + 4]!;
            opaque ||= alpha > 120;
            partial ||= alpha > 0 && alpha < 255;
          }
        expect(opaque && partial, item.id).toBe(true);
        continue;
      }
      const result = validateLibraryPreset(JSON.parse(read(item.file)));
      if (!result.ok) throw Error(item.id + ' ' + result.error.join(', '));
      expect(result.value.id).toBe(item.id);
      expect(result.value.previewClass).toBe(item.preview.animationCss);
      expect(css).toContain('@keyframes ' + result.value.previewKeyframes);
      for (const end of [2.04, 6]) {
        const compiled = compileLibraryPreset(result.value, { ...context, clipEndTicks: ticks(end) });
        expect(compiled.ops).toHaveLength(result.value.channels.length);
        for (const op of compiled.ops) {
          if (op.op !== 'setKeys') throw Error(item.id);
          const times = op.keys.map((k) => BigInt(k.ticks));
          expect(times.length).toBeGreaterThan(0);
          expect(
            times.every(
              (t, i) => t >= BigInt(ticks(2)) && t <= BigInt(ticks(end)) && (!i || t > times[i - 1]!),
            ),
          ).toBe(true);
        }
      }
    }
  });
});
