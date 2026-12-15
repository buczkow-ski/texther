#!/usr/bin/env node
// spec: BUILD_AND_INSTALL §8 — Synchronize version across package.json, native/CMakeLists.txt, and installer/win/Texther.iss
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const version = process.argv[2] ?? pkg.version;

if (!/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/.test(version)) {
  console.error(`Invalid semver: ${version}`);
  process.exit(1);
}

const numericVersion = version.split('-')[0];

pkg.version = version;
writeFileSync(resolve(ROOT, 'package.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8');

const cmakePath = resolve(ROOT, 'native/CMakeLists.txt');
try {
  const cmake = readFileSync(cmakePath, 'utf8');
  const next = cmake.replace(/(project\s*\(\s*Texther\s+VERSION\s+)[\d.]+/i, `$1${numericVersion}`);
  if (next !== cmake) writeFileSync(cmakePath, next, 'utf8');
} catch {
  // native/CMakeLists.txt optional
}

const issPath = resolve(ROOT, 'installer/win/Texther.iss');
try {
  const iss = readFileSync(issPath, 'utf8');
  const next = iss.replace(/(#define\s+MyAppVersion\s+")[^"]+(")/i, `$1${version}$2`);
  if (next !== iss) writeFileSync(issPath, next, 'utf8');
} catch {
  // installer/win/Texther.iss optional
}

console.log(`sync-version: synchronized version ${version}`);
