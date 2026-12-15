// spec: ARCHITECTURE §3.5, BUILD §2.1
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateEs3Source } from './check-es3.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

let gitSha = 'dev';
try {
  gitSha = execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
    .toString()
    .trim();
} catch {
  gitSha = 'uncommitted';
}

function readUtf8NoBom(filePath) {
  return readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

const outDir = join(ROOT, 'dist', 'cep', 'jsx');
mkdirSync(outDir, { recursive: true });

const parts = [];
parts.push(`/* Texther ExtendScript bundle v${pkg.version} (${gitSha}) — ES3 only */`);

const json2Path = join(ROOT, 'jsx', 'vendor', 'json2.js');
if (existsSync(json2Path)) {
  parts.push(readUtf8NoBom(json2Path).trim());
}

const srcDir = join(ROOT, 'jsx', 'src');
const jsxParts = [];
if (existsSync(srcDir)) {
  const files = readdirSync(srcDir)
    .filter((f) => f.endsWith('.jsx'))
    .sort();
  for (const f of files) {
    const content = readUtf8NoBom(join(srcDir, f))
      .replace(/__TEXTHER_VERSION__/g, pkg.version)
      .trim();
    jsxParts.push(`/* --- ${f} --- */\n${content}`);
  }
} else {
  jsxParts.push(`var TX = { VERSION: '${pkg.version}', handlers: {}, dispatch: function() { return '{"ok":false}'; } };`);
}

parts.push(jsxParts.join('\n\n'));

const bundle = parts.join('\n\n') + '\n';
const errors = validateEs3Source(bundle, 'dist/cep/jsx/texther.jsx');
if (errors.length > 0) {
  console.error('build-jsx: ES3 validation failed:\n' + errors.map((e) => '  - ' + e).join('\n'));
  process.exit(1);
}

const outFile = join(outDir, 'texther.jsx');
writeFileSync(outFile, bundle, 'utf8');
console.log(`build-jsx: wrote ${outFile}`);
