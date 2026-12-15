#!/usr/bin/env node
// spec: BUILD_AND_INSTALL §2.4, §4.5 — Package dist/cep into a production ZIP (excluding .debug) and optional ZXPSignCmd-signed ZXP
import { execFileSync } from 'node:child_process';
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import JSZip from 'jszip';

const ROOT = resolve(import.meta.dirname, '..');
const CEP_DIR = resolve(ROOT, 'dist/cep');
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const OUT_ZIP = resolve(ROOT, `dist/com.texther.premiere-${pkg.version}.zip`);

if (!existsSync(CEP_DIR)) {
  console.error('dist/cep does not exist. Run `npm run build` first.');
  process.exit(1);
}

const EXCLUDED_NAMES = new Set(['.debug']);
const zip = new JSZip();

function addDir(dir) {
  for (const name of readdirSync(dir)) {
    if (EXCLUDED_NAMES.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) addDir(full);
    else {
      const rel = relative(CEP_DIR, full).replace(/\\/g, '/');
      zip.file(rel, readFileSync(full));
    }
  }
}

addDir(CEP_DIR);

await new Promise((res, rej) => {
  zip
    .generateNodeStream({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } })
    .pipe(createWriteStream(OUT_ZIP))
    .on('finish', res)
    .on('error', rej);
});

console.log(`package-cep: wrote ${OUT_ZIP}`);

// Optional signed ZXP when ZXP_CERT_P12 is provided (BUILD_AND_INSTALL §4.5)
const certP12 = process.env['ZXP_CERT_P12'];
if (certP12) {
  const certPass = process.env['ZXP_CERT_PASSWORD'] ?? '';
  const signCmd = process.env['ZXP_SIGN_CMD'] || 'ZXPSignCmd';
  const tsaUrl = process.env['ZXP_TSA_URL'] || 'http://timestamp.digicert.com';
  const releaseDir = resolve(ROOT, 'dist/release');
  mkdirSync(releaseDir, { recursive: true });
  const outZxp = resolve(releaseDir, `texther-${pkg.version}.zxp`);
  if (existsSync(outZxp)) rmSync(outZxp, { force: true });

  const stageDir = mkdtempSync(join(tmpdir(), 'texther-zxp-stage-'));
  try {
    cpSync(CEP_DIR, stageDir, {
      recursive: true,
      filter: (src) => !EXCLUDED_NAMES.has(relative(CEP_DIR, src).split(/[\\/]/).pop() ?? ''),
    });
    const args = ['-sign', stageDir, outZxp, certP12, certPass];
    if (tsaUrl) args.push('-tsa', tsaUrl);
    execFileSync(signCmd, args, { stdio: 'inherit' });
    console.log(`package-cep: wrote signed ZXP ${outZxp}`);
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
}
