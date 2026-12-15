// Run with Node 22.18+ (built-in TypeScript stripping). No build or helper required.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUNDLED_SFX_SPECS,
  SFX_SAMPLE_RATE as sampleRate,
  computePeakOffsetSec,
  computeWaveformPeaks,
  synthesizeSfx,
} from '../src/core/audio/sfx-synth.ts';

const library = fileURLToPath(new URL('../assets/library/', import.meta.url));
const sfx = join(library, 'sfx');
const previews = join(library, 'previews');
const channels = 2;
mkdirSync(sfx, { recursive: true });
mkdirSync(previews, { recursive: true });

function encodeWav(samples) {
  const blockAlign = channels * 2;
  const wav = Buffer.alloc(44 + samples.byteLength);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(blockAlign * sampleRate, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples.byteLength, 40);
  for (let i = 0; i < samples.length; i++) wav.writeInt16LE(samples[i], 44 + i * 2);
  return wav;
}

function thumbnail({ name, durationSec, waveformPeaks }) {
  const bars = waveformPeaks
    .map((peak, i) => {
      const height = Math.max(1, Math.round(peak * 48));
      return `M${17 + 3 * i} ${90 - height}v${height * 2}`;
    })
    .join('');
  const duration = `${durationSec.toFixed(2)} s`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="202" viewBox="0 0 360 202" role="img">
  <title>${name} · ${duration}</title>
  <rect width="360" height="202" fill="#1A1A1A"/>
  <path d="M16 42h328M16 66h328M16 90h328M16 114h328M16 138h328M98 30v120M180 30v120M262 30v120" stroke="#2B2B2B"/>
  <path d="${bars}" fill="none" stroke="#F59E0B" stroke-width="2" stroke-linecap="round"/>
  <rect x="269" y="160" width="76" height="28" rx="6" fill="#333333"/>
  <text x="307" y="179" fill="#E6E6E6" font-family="monospace" font-size="15" text-anchor="middle">${duration}</text>
</svg>
`;
}

const items = [];
const catalog = [];
for (const spec of BUNDLED_SFX_SPECS) {
  const { slug, name, subcategory, direction, pan, tags } = spec;
  const id = `sfx.${slug}`;
  const file = `${slug}.wav`;
  const poster = `previews/sfx-${slug}.svg`;
  const pcm = synthesizeSfx(spec);
  const durationSec = pcm.length / (sampleRate * channels);
  const peakOffsetSec = computePeakOffsetSec(pcm, sampleRate, channels);
  const waveformPeaks = computeWaveformPeaks(pcm, channels, 109).map((value) => Number(value.toFixed(4)));
  const item = {
    id,
    slug,
    name,
    file,
    durationSec,
    channels,
    peakOffsetSec,
    direction,
    pan,
    tags,
    waveformPeaks,
  };
  items.push(item);
  catalog.push({
    id,
    category: 'sfx',
    subcategory,
    name,
    tags,
    kind: 'sfx',
    file: `sfx/${file}`,
    preview: { poster },
    aspect: 'any',
    durationSec,
    meta: { direction, peakOffsetSec, waveformPeaks },
  });
  writeFileSync(join(sfx, file), encodeWav(pcm));
  writeFileSync(join(library, poster), thumbnail(item));
}

writeFileSync(join(sfx, 'manifest.json'), JSON.stringify({ version: 1, sampleRate, items }, null, 2) + '\n');
writeFileSync(join(library, 'catalog.pack3.json'), JSON.stringify({ items: catalog }, null, 2) + '\n');
console.log(
  `Generated ${items.length} stereo PCM16 WAVs at ${sampleRate} Hz, ${items.length} SVG previews, manifest.json and catalog.pack3.json.`,
);
