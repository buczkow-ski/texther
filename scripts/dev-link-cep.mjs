#!/usr/bin/env node
// spec: BUILD_AND_INSTALL §3.4 — Symlink dist/cep into Adobe CEP extensions folder for local Premiere Pro dev
import { lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SOURCE = resolve(ROOT, 'dist/cep');
const EXT_ID = 'com.texther.premiere';
const remove = process.argv.includes('--remove');

const cepBase =
  platform() === 'win32'
    ? join(process.env['APPDATA'] || join(homedir(), 'AppData', 'Roaming'), 'Adobe', 'CEP', 'extensions')
    : join(homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions');

const target = join(cepBase, EXT_ID);

// Use lstatSync so dangling Windows junctions / broken symlinks are detected and cleanly removed before linking
function entryExists(pathStr) {
  try {
    lstatSync(pathStr);
    return true;
  } catch {
    return false;
  }
}

if (remove) {
  if (entryExists(target)) {
    rmSync(target, { recursive: true, force: true });
    console.log(`dev-link-cep: removed ${target}`);
  } else {
    console.log(`dev-link-cep: nothing at ${target}`);
  }
  process.exit(0);
}

mkdirSync(cepBase, { recursive: true });
if (entryExists(target)) {
  rmSync(target, { recursive: true, force: true });
}
symlinkSync(SOURCE, target, platform() === 'win32' ? 'junction' : 'dir');
console.log(`dev-link-cep: linked ${target} -> ${SOURCE}`);
