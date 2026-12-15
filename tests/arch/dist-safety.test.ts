// spec: PLAN §7.9, §7.10, BUILD_AND_INSTALL §2.4 (Production CEP bundle safety: zero new Function, zero competitor branding, zero .debug in release packages)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');

function walkFiles(dir: string, exts: Set<string>, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist' || name === '.venv-native') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, exts, out);
    else if (exts.has(name.slice(name.lastIndexOf('.')))) out.push(full);
  }
  return out;
}

describe('clean-room & production bundle safety', () => {
  it('contains zero competitor branding in src/, jsx/, cep/, installer/', () => {
    const forbidden = /\bfledit\b/i;
    const dirs = ['src', 'jsx', 'cep', 'installer'];
    const exts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.html', '.json', '.xml', '.tmpl', '.iss', '.sh', '.ps1']);
    const hits: string[] = [];
    for (const d of dirs) {
      for (const file of walkFiles(join(ROOT, d), exts)) {
        const text = readFileSync(file, 'utf8');
        if (forbidden.test(text)) hits.push(file);
      }
    }
    expect(hits).toEqual([]);
  });

  it('has no new Function() in dist/cep JS assets when built', () => {
    const assetsDir = join(ROOT, 'dist', 'cep', 'assets');
    if (!existsSync(assetsDir)) return;
    const hits: string[] = [];
    for (const file of walkFiles(assetsDir, new Set(['.js']))) {
      const text = readFileSync(file, 'utf8');
      if (/\bnew\s+Function\b/.test(text)) hits.push(file);
    }
    expect(hits).toEqual([]);
  });

  it('excludes .debug from packaged dist/com.texther.premiere-*.zip archives when present', async () => {
    const distDir = join(ROOT, 'dist');
    if (!existsSync(distDir)) return;
    const zips = readdirSync(distDir).filter((f) => /^com\.texther\.premiere-.*\.zip$/i.test(f));
    for (const zipName of zips) {
      const buf = readFileSync(join(distDir, zipName));
      const archive = await JSZip.loadAsync(buf);
      const debugEntries = Object.keys(archive.files).filter(
        (entry) => entry === '.debug' || entry.endsWith('/.debug'),
      );
      expect(debugEntries, `${zipName} must not contain CEP .debug file`).toEqual([]);
    }
  });

  it('excludes .debug in Windows and macOS installer scripts and registers uri subcommand on Windows', () => {
    const iss = readFileSync(join(ROOT, 'installer', 'win', 'Texther.iss'), 'utf8');
    expect(iss).toMatch(/Excludes:\s*"\.debug"/);
    expect(iss).toMatch(/TextherHelper\.exe""\s+uri\s+""%1"""/);
    expect(iss).not.toMatch(/TextherHelper\.exe""\s+open\s+""%1"""/);

    const macPkg = readFileSync(join(ROOT, 'installer', 'mac', 'build-pkg.sh'), 'utf8');
    expect(macPkg).toMatch(/rm\s+-f\s+"\$EXT_DST\/\.debug"/);
    expect(macPkg).toMatch(/pkill\s+-x\s+TextherHelper/);
  });
});
