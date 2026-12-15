// spec: UI_DESIGN §6, BUILD §2.4 (generates CEP panel PNG icons from amber Texther mark)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function renderSolidTIcon(size, bgRgba, fgRgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const pad = Math.floor(size * 0.22);
  const barH = Math.max(2, Math.floor(size * 0.14));
  const stemW = Math.max(2, Math.floor(size * 0.18));
  const cx = Math.floor(size / 2);

  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const inTopBar = y >= pad && y < pad + barH && x >= pad && x < size - pad;
      const inStem = y >= pad && y < size - pad && Math.abs(x - cx) <= Math.floor(stemW / 2);
      const rgba = inTopBar || inStem ? fgRgba : bgRgba;
      const p = rowOff + 1 + x * 4;
      raw[p] = rgba[0];
      raw[p + 1] = rgba[1];
      raw[p + 2] = rgba[2];
      raw[p + 3] = rgba[3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = join(ROOT, 'cep', 'icons');
mkdirSync(outDir, { recursive: true });

const variants = [
  ['icon-normal.png', 23, [217, 119, 6, 255], [255, 255, 255, 255]],
  ['icon-rollover.png', 23, [245, 158, 11, 255], [255, 255, 255, 255]],
  ['icon-dark.png', 23, [217, 119, 6, 255], [255, 255, 255, 255]],
  ['icon-dark-rollover.png', 23, [251, 191, 36, 255], [26, 18, 5, 255]],
  ['icon-normal@2x.png', 46, [217, 119, 6, 255], [255, 255, 255, 255]],
  ['icon-dark@2x.png', 46, [217, 119, 6, 255], [255, 255, 255, 255]],
];

for (const [name, size, bg, fg] of variants) {
  writeFileSync(join(outDir, name), renderSolidTIcon(size, bg, fg));
}
console.log(`gen-icons: wrote ${variants.length} PNGs to cep/icons/`);
