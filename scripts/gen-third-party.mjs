#!/usr/bin/env node
// spec: BUILD_AND_INSTALL §6 — Generate & verify THIRD_PARTY_LICENSES.md
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT_FILE = resolve(ROOT, 'THIRD_PARTY_LICENSES.md');
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const staticEntries = JSON.parse(readFileSync(resolve(ROOT, 'scripts/third-party-static.json'), 'utf8')).entries;

const npmDeps = Object.entries(pkg.dependencies ?? {}).map(([name, version]) => ({
  name,
  version: String(version),
  license: 'MIT',
  url: `https://www.npmjs.com/package/${name}`,
  usage: 'Runtime JavaScript dependency bundled in CEP panel',
}));

const all = [...npmDeps, ...staticEntries];

const lines = [
  '# Third-Party Licenses & Notices',
  '',
  'Texther is licensed under the **MIT License** and bundles or downloads only permissive open-source components listed below.',
  '',
  '| Component | Version | License | Usage | Source |',
  '| --- | --- | --- | --- | --- |',
  ...all.map((e) => `| ${e.name} | ${e.version} | ${e.license} | ${e.usage} | ${e.url} |`),
  '',
];

const generated = lines.join('\n');

if (process.argv.includes('--check')) {
  let existing = '';
  try {
    existing = readFileSync(OUT_FILE, 'utf8');
  } catch {
    console.error('THIRD_PARTY_LICENSES.md is missing. Run `npm run third-party`.');
    process.exit(1);
  }
  if (existing.replace(/\r\n/g, '\n') !== generated) {
    console.error('THIRD_PARTY_LICENSES.md is out of date. Run `npm run third-party`.');
    process.exit(1);
  }
  console.log('gen-third-party: OK');
} else {
  writeFileSync(OUT_FILE, generated, 'utf8');
  console.log(`gen-third-party: wrote ${all.length} entries to THIRD_PARTY_LICENSES.md`);
}
