// spec: BUILD_AND_INSTALL §2.4 (assemble full dist/cep extension directory & clean stale build outputs)
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distCep = join(ROOT, 'dist', 'cep');

// Pre-build hook (`node scripts/assemble-cep.mjs --clean-assets`): remove stale hashed Vite JS/CSS bundles
// in dist/cep/assets/ while preserving static assets, bin/, jsx/, CSXS/.
if (process.argv.includes('--clean-assets')) {
  const assetsDir = join(distCep, 'assets');
  if (existsSync(assetsDir)) {
    let removed = 0;
    for (const entry of readdirSync(assetsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (/\.(?:js|css|mjs)(?:\.map)?$/i.test(entry.name)) {
        rmSync(join(assetsDir, entry.name), { force: true });
        removed += 1;
      }
    }
    if (removed > 0) {
      console.log(`assemble-cep: cleaned ${removed} stale JS/CSS asset(s) from dist/cep/assets`);
    }
  }
  process.exit(0);
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

mkdirSync(join(distCep, 'CSXS'), { recursive: true });
mkdirSync(join(distCep, 'lib'), { recursive: true });
mkdirSync(join(distCep, 'icons'), { recursive: true });

// 1. Manifest with version injected (strip leading comment if any)
const tmpl = readFileSync(join(ROOT, 'cep', 'CSXS', 'manifest.xml.tmpl'), 'utf8')
  .replace(/^\/\/.*\r?\n/, '')
  .replace(/\$\{VERSION\}/g, pkg.version);
writeFileSync(join(distCep, 'CSXS', 'manifest.xml'), tmpl, 'utf8');

// 2. Dev .debug file (excluded from production ZIP & installers by package-cep.mjs / Texther.iss / build-pkg.sh)
if (existsSync(join(ROOT, 'cep', '.debug'))) {
  cpSync(join(ROOT, 'cep', '.debug'), join(distCep, '.debug'));
}

// 3. CSInterface.js
cpSync(join(ROOT, 'cep', 'lib', 'CSInterface.js'), join(distCep, 'lib', 'CSInterface.js'));

// 4. Icons
if (existsSync(join(ROOT, 'cep', 'icons'))) {
  cpSync(join(ROOT, 'cep', 'icons'), join(distCep, 'icons'), { recursive: true });
}

// 5. Assets
if (existsSync(join(ROOT, 'assets'))) {
  cpSync(join(ROOT, 'assets'), join(distCep, 'assets'), { recursive: true });
}

// 6. Native binaries if present (skip identical files when TextherHelper is locked by Premiere; prune stale files)
const nativeBin = join(ROOT, 'dist', 'native', 'bin');
function filesIdentical(a, b) {
  const sa = statSync(a);
  const sb = statSync(b);
  if (sa.size !== sb.size) return false;
  return Buffer.compare(readFileSync(a), readFileSync(b)) === 0;
}
function syncDirResilient(srcDir, dstDir) {
  mkdirSync(dstDir, { recursive: true });
  const srcEntries = readdirSync(srcDir, { withFileTypes: true });
  const srcNames = new Set(srcEntries.map((e) => e.name));

  // Prune stale files/dirs in dstDir that no longer exist in srcDir
  for (const existing of readdirSync(dstDir, { withFileTypes: true })) {
    if (!srcNames.has(existing.name)) {
      const stalePath = join(dstDir, existing.name);
      try {
        rmSync(stalePath, { recursive: true, force: true });
      } catch (err) {
        if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
          throw new Error(
            `assemble-cep: stale binary ${existing.name} in dist/cep/bin is locked by a running process. Close Premiere Pro or stop TextherHelper.exe and rebuild.`,
            { cause: err },
          );
        }
        throw err;
      }
    }
  }

  for (const entry of srcEntries) {
    const s = join(srcDir, entry.name);
    const d = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      syncDirResilient(s, d);
      continue;
    }
    if (existsSync(d) && filesIdentical(s, d)) {
      continue;
    }
    try {
      cpSync(s, d, { force: true });
    } catch (err) {
      if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EPIPE')) {
        throw new Error(
          `assemble-cep: ${entry.name} is locked by a running process and differs from dist/native/bin. Close Premiere Pro or stop TextherHelper.exe and rebuild.`,
          { cause: err },
        );
      }
      throw err;
    }
  }
}
if (existsSync(nativeBin)) {
  syncDirResilient(nativeBin, join(distCep, 'bin'));
}

// 7. License files
for (const doc of ['LICENSE', 'THIRD_PARTY_LICENSES.md']) {
  const src = join(ROOT, doc);
  if (existsSync(src)) {
    cpSync(src, join(distCep, doc));
  }
}

console.log(`assemble-cep: assembled dist/cep (v${pkg.version})`);
