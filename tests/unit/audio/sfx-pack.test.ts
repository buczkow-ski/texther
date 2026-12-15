import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import catalog from '../../../assets/library/catalog.json';
import manifest from '../../../assets/library/sfx/manifest.json';
import {
  BUNDLED_SFX_SPECS,
  computePeakOffsetSec,
  computeWaveformPeaks,
  synthesizeSfx,
} from '../../../src/core/audio/sfx-synth';
import { parseWavHeader } from '../../../src/core/audio/wav';
import { validateLibraryCatalog } from '../../../src/core/library/catalog';
import { pickZoomSfx, type SfxCandidate } from '../../../src/core/zoom/sfx-pick';

const library = resolve(__dirname, '../../../assets/library');
const candidates = manifest.items.map(({ direction, file, ...metadata }): SfxCandidate => ({
  ...metadata,
  path: join(library, 'sfx', file),
  ...(direction === 'in' || direction === 'out' || direction === 'pan' ? { direction } : {}),
}));

function readPcm(item: (typeof manifest.items)[number]) {
  const wav = readFileSync(join(library, 'sfx', item.file));
  const result = parseWavHeader(wav);
  if (!result.ok) throw new Error(result.error);
  const header = result.value;
  expect(wav.readUInt32LE(4)).toBe(wav.byteLength - 8);
  expect(header).toMatchObject({
    audioFormat: 1,
    channels: 2,
    sampleRate: 48000,
    bitsPerSample: 16,
    byteRate: 192000,
    blockAlign: 4,
    dataOffset: 44,
    dataByteLength: wav.byteLength - 44,
  });
  expect(header.channels).toBe(item.channels);
  expect(Math.abs(header.durationSec - item.durationSec)).toBeLessThan(0.005);
  return Int16Array.from({ length: header.dataByteLength / 2 }, (_, i) =>
    wav.readInt16LE(header.dataOffset + i * 2),
  );
}

describe('Bundled SFX pack', () => {
  it('ships a matching catalog, manifest, and waveform poster for every patch', () => {
    expect(manifest).toMatchObject({ version: 1, sampleRate: 48000 });
    expect(manifest.items.length).toBeGreaterThanOrEqual(23);
    expect(new Set(manifest.items.map((item) => item.id)).size).toBe(manifest.items.length);
    expect(manifest.items.map((item) => item.slug)).toEqual(BUNDLED_SFX_SPECS.map((spec) => spec.slug));
    const sfxCatalogItems = catalog.items.filter((entry) => entry.category === 'sfx');
    expect(sfxCatalogItems).toHaveLength(manifest.items.length);
    const parsed = validateLibraryCatalog(catalog);
    if (!parsed.ok) throw new Error(parsed.error.join('\n'));
    for (const item of manifest.items) {
      const poster = `previews/sfx-${item.slug}.svg`;
      expect(item.id).toBe(`sfx.${item.slug}`);
      expect(item.file).toBe(`${item.slug}.wav`);
      expect(sfxCatalogItems.find((entry) => entry.id === item.id)).toMatchObject({
        category: 'sfx',
        kind: 'sfx',
        file: 'sfx/' + item.file,
        preview: { poster },
        durationSec: item.durationSec,
        name: item.name,
        tags: item.tags,
        meta: {
          direction: item.direction,
          peakOffsetSec: item.peakOffsetSec,
          waveformPeaks: item.waveformPeaks,
        },
        aspect: 'any',
      });
      const svg = readFileSync(join(library, poster), 'utf8');
      expect(svg).toContain('#F59E0B');
      expect(svg).toContain(item.durationSec.toFixed(2) + ' s');
    }
  });

  it.each(manifest.items)('$slug has clean PCM, measured metadata and reproducible samples', (item) => {
    const pcm = readPcm(item);
    let sum = 0,
      peak = 0;
    for (const sample of pcm) {
      const value = sample / 32768;
      sum += value * value;
      peak = Math.max(peak, Math.abs(value));
    }
    expect(Number.isFinite(sum)).toBe(true);
    expect(Math.sqrt(sum / pcm.length)).toBeGreaterThan(0.005);
    expect(peak).toBeLessThan(10 ** (-1 / 20));
    expect([...pcm.slice(0, 2), ...pcm.slice(-2)]).toEqual([0, 0, 0, 0]);
    expect(computePeakOffsetSec(pcm, manifest.sampleRate, item.channels)).toBe(item.peakOffsetSec);
    expect(item.peakOffsetSec).toBeLessThan(item.durationSec * 0.6);
    expect(item.waveformPeaks.length).toBeGreaterThan(64);
    expect(item.waveformPeaks).toEqual(
      computeWaveformPeaks(pcm, item.channels, item.waveformPeaks.length).map((p) => Number(p.toFixed(4))),
    );
    expect(Math.max(...item.waveformPeaks)).toBe(1);
    expect(Math.min(...item.waveformPeaks)).toBeGreaterThanOrEqual(0);
    const spec = BUNDLED_SFX_SPECS.find((s) => s.slug === item.slug)!;
    const first = synthesizeSfx(spec);
    const second = synthesizeSfx(spec);
    expect(Buffer.from(first.buffer).equals(Buffer.from(second.buffer))).toBe(true);
    expect(Buffer.from(first.buffer).equals(Buffer.from(pcm.buffer))).toBe(true);
  });

  it('finds sustained stereo energy ahead of a louder tail or a single transient', () => {
    const samples = new Float32Array(200);
    samples[3] = 2;
    for (let frame = 24; frame < 36; frame++) samples[frame * 2 + 1] = 1;
    samples.fill(3, 140);
    expect(computePeakOffsetSec(samples, 1000, 2)).toBe(0.03);
    expect(computeWaveformPeaks([0, -2, 1, 0, 0, 0], 2, 3)).toEqual([1, 0.5, 0]);
    expect(computeWaveformPeaks([], 2, 3)).toEqual([0, 0, 0]);
  });

  it('preserves the clean -14 dBFS 1 kHz sine including 5 ms fades', () => {
    const pcm = readPcm(manifest.items.find((item) => item.slug === 'censor-beep-1khz')!);
    let error = 0;
    for (let i = 0; i < pcm.length / 2; i++) {
      const fade = Math.min(1, i / 240, (pcm.length / 2 - 1 - i) / 240);
      const target = 32767 * 10 ** (-14 / 20) * Math.sin((2 * Math.PI * i) / 48) * fade;
      error = Math.max(error, Math.abs(pcm[i * 2]! - target), Math.abs(pcm[i * 2 + 1]! - target));
    }
    expect(error).toBeLessThan(0.501);
  });

  it.each([
    ['in', 0.48, 0, 'whoosh-zoom-in'],
    ['out', 0.5, 0, 'whoosh-zoom-out'],
    ['pan', 0.35, -0.8, 'whoosh-pan-left'],
    ['pan', 0.35, 0.8, 'whoosh-pan-right'],
  ] as const)('picks %s at %s s with pan %s', (direction, targetDurationSec, panOffset, slug) => {
    const result = pickZoomSfx(candidates, { direction, targetDurationSec, panOffset });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.candidate).toMatchObject({ id: 'sfx.' + slug, direction, pan: panOffset });
    if (direction === 'pan') {
      const pcm = readPcm(manifest.items.find((item) => item.slug === slug)!);
      let before = 0,
        after = 0;
      for (let i = 0; i < pcm.length; i += 2) {
        const balance = pcm[i + 1]! ** 2 - pcm[i]! ** 2;
        if (i < pcm.length / 2) before += balance;
        else after += balance;
      }
      expect(before * panOffset).toBeLessThan(0);
      expect(after * panOffset).toBeGreaterThan(0);
    }
  });
});
