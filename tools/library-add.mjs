#!/usr/bin/env node
// spec: FEATURES §5.1, LOCALIZATION §3.3
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CATALOG = join(ROOT, 'assets', 'library', 'catalog.json');
const VALID_CATEGORIES = new Set([
  'transitions',
  'text',
  'basic',
  'message',
  'social-media',
  'timer',
  'counter',
  'highlight',
  'video-effects',
  'liquid-glass',
  'camera-3d',
  'logo-3d',
  'sfx',
]);

function parseArgs(argv) {
  const out = { tags: [], aspect: '16:9', kind: 'mogrt', durationSec: 3.0, catalog: DEFAULT_CATALOG };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--file') out.file = argv[++i];
    else if (arg === '--id') out.id = argv[++i];
    else if (arg === '--category') out.category = argv[++i];
    else if (arg === '--subcategory') out.subcategory = argv[++i];
    else if (arg === '--name') out.name = argv[++i];
    else if (arg === '--tags') out.tags = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--aspect') out.aspect = argv[++i];
    else if (arg === '--kind') out.kind = argv[++i];
    else if (arg === '--duration') out.durationSec = Number(argv[++i]);
    else if (arg === '--catalog') out.catalog = resolve(argv[++i]);
  }
  return out;
}

function slugify(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extractName(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    return v.strDB ?? v.en_US ?? Object.values(v).find((x) => typeof x === 'string') ?? '';
  }
  return '';
}

export async function addMogrtToCatalog(opts) {
  if (!opts.file) throw new Error('--file <path/to/template.mogrt> is required');
  if (!opts.category || !VALID_CATEGORIES.has(opts.category)) {
    throw new Error(`--category must be one of: ${[...VALID_CATEGORIES].join(', ')}`);
  }

  const absMogrt = resolve(opts.file);
  const bytes = readFileSync(absMogrt);
  const zip = await JSZip.loadAsync(bytes);
  const defFile = zip.file('definition.json') ?? zip.file(/\/definition\.json$/i)[0];
  if (!defFile) throw new Error('MOGRT is missing definition.json');

  const def = JSON.parse(await defFile.async('string'));
  const controls = Array.isArray(def.clientControls)
    ? def.clientControls
    : Array.isArray(def.controls)
      ? def.controls
      : [];

  const textParams = [];
  const colorParams = [];
  const fontParams = [];
  for (const c of controls) {
    const label = extractName(c.uiName ?? c.displayName ?? c.name).trim();
    if (!label) continue;
    const t = String(c.type ?? c.controlType ?? '').toLowerCase();
    if (t === '6' || t.includes('text') || label.toLowerCase().includes('text')) textParams.push(label);
    else if (t === '4' || t.includes('color') || label.toLowerCase().includes('color')) colorParams.push(label);
    else if (t.includes('font') || label.toLowerCase().includes('font')) fontParams.push(label);
  }

  const itemName = opts.name || extractName(def.capsuleName ?? def.name) || basename(absMogrt, extname(absMogrt));
  const id = opts.id || `${opts.category}.${slugify(itemName)}`;
  const catalogPath = opts.catalog || DEFAULT_CATALOG;
  const catalogDir = dirname(catalogPath);
  const relFile = relative(catalogDir, absMogrt).replace(/\\/g, '/');

  let posterRel = `previews/${id}.png`;
  const thumbFile = zip.file('thumb.png') ?? zip.file('thumbnail.png') ?? zip.file(/\/thumb(?:nail)?\.png$/i)[0];
  if (thumbFile) {
    const posterAbs = join(catalogDir, posterRel);
    mkdirSync(dirname(posterAbs), { recursive: true });
    writeFileSync(posterAbs, await thumbFile.async('nodebuffer'));
  }

  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const entry = {
    id,
    category: opts.category,
    ...(opts.subcategory ? { subcategory: opts.subcategory } : {}),
    name: itemName,
    tags: opts.tags ?? [],
    kind: opts.kind ?? 'mogrt',
    file: relFile,
    preview: { poster: posterRel },
    aspect: opts.aspect ?? '16:9',
    durationSec: Number.isFinite(opts.durationSec) && opts.durationSec > 0 ? opts.durationSec : 3.0,
    editable: { textParams, colorParams, fontParams },
  };

  const existingIdx = catalog.items.findIndex((it) => it.id === id);
  if (existingIdx >= 0) catalog.items[existingIdx] = entry;
  else catalog.items.push(entry);

  writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + '\n', 'utf8');

  const glyphsVerified = Boolean(def.glyphsVerified ?? def.texther?.glyphsVerified);
  return { entry, glyphsVerified };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const opts = parseArgs(process.argv.slice(2));
  addMogrtToCatalog(opts)
    .then(({ entry, glyphsVerified }) => {
      console.log(`Registered "${entry.id}" (${entry.name}) in ${opts.catalog}`);
      if (!glyphsVerified) {
        console.warn(
          '[LOCALIZATION §3.3 REMINDER] Verify Polish diacritics (ąćęłńóśźżĄĆĘŁŃÓŚŹŻ) render cleanly in this MOGRT and set "glyphsVerified": true in definition.json.',
        );
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
