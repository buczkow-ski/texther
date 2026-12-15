// spec: ARCHITECTURE §2.2, PLAN Phase 0
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const NODE_BUILTINS = new Set([
  'fs',
  'path',
  'os',
  'http',
  'https',
  'net',
  'tls',
  'crypto',
  'child_process',
  'stream',
  'url',
  'util',
  'events',
  'buffer',
  'vm',
  'zlib',
  'worker_threads',
  'readline',
]);

const IMPORT_RE =
  /(?:^|[\r\n;])\s*(?:import\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?|export\s+(?:type\s+)?[\s\S]*?\s+from\s+)['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

const DOM_CEP_GLOBALS_RE = /\b(?:window|document|HTMLElement|localStorage|sessionStorage|CSInterface|__adobe_cep__|cep_node)\b/;

function walkTs(dir, out = []) {
  try {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walkTs(full, out);
      } else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) {
        out.push(full);
      }
    }
  } catch {
    // directory may not exist yet
  }
  return out;
}

function stripCommentsAndStringsForGlobalCheck(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\r\n]*/g, '')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

export function extractImports(code) {
  const imports = [];
  for (const re of [IMPORT_RE, DYNAMIC_IMPORT_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(code)) !== null) {
      if (m[1]) imports.push(m[1]);
    }
  }
  return imports;
}

function normalizePosix(p) {
  return p.replace(/\\/g, '/');
}

function isNodeBuiltin(spec) {
  if (spec.startsWith('node:')) return true;
  return NODE_BUILTINS.has(spec.split('/')[0]);
}

/**
 * Checks a single source file against ARCHITECTURE §2.2 import boundaries.
 * @param {string} relPath posix path relative to repo root (e.g. "src/core/foo.ts")
 * @param {string} code file contents
 * @returns {string[]} violation messages
 */
export function checkFileBoundaries(relPath, code) {
  const norm = normalizePosix(relPath);
  const violations = [];
  const imports = extractImports(code);

  const layer = norm.startsWith('src/core/')
    ? 'core'
    : norm.startsWith('src/bridge/')
      ? 'bridge'
      : norm.startsWith('src/')
        ? 'ui'
        : 'other';

  if (layer === 'other') return violations;

  const isNodeOrCepAdapter =
    norm.startsWith('src/bridge/cep/') ||
    norm.startsWith('src/bridge/node/') ||
    norm.startsWith('src/bridge/storage/node-file-store.ts') ||
    norm.startsWith('src/bridge/mock/');

  for (const spec of imports) {
    if (isNodeBuiltin(spec)) {
      if (layer === 'core' || layer === 'ui' || (layer === 'bridge' && !isNodeOrCepAdapter)) {
        violations.push(`${norm}: forbidden Node built-in import "${spec}"`);
      }
      continue;
    }

    if (spec.startsWith('.')) {
      const target = normalizePosix(relative(ROOT, resolve(ROOT, dirname(norm), spec)));
      if (layer === 'core') {
        if (target.startsWith('src/bridge') || target.startsWith('src/panel') || target.startsWith('src/background') || target.startsWith('src/searchbar') || target.startsWith('src/animator') || target.startsWith('src/demo')) {
          violations.push(`${norm}: src/core cannot import "${spec}" (resolves to ${target})`);
        }
      } else if (layer === 'bridge') {
        if (target.startsWith('src/panel') || target.startsWith('src/background') || target.startsWith('src/searchbar') || target.startsWith('src/animator') || target.startsWith('src/demo')) {
          violations.push(`${norm}: src/bridge cannot import UI layer "${spec}" (resolves to ${target})`);
        }
      } else if (layer === 'ui') {
        // UI may only import bridge via src/bridge/index.ts, host-api, host-types, helper-api, helper-types, errors, bus-events, storage
        if (
          target.startsWith('src/bridge/cep/') ||
          target.startsWith('src/bridge/node/')
        ) {
          violations.push(`${norm}: UI layer cannot import bridge adapter internals "${spec}" (${target}); use src/bridge/index.ts`);
        }
      }
    }
  }

  if (layer === 'core') {
    const cleaned = stripCommentsAndStringsForGlobalCheck(code);
    const gm = cleaned.match(DOM_CEP_GLOBALS_RE);
    if (gm) {
      violations.push(`${norm}: src/core references forbidden DOM/CEP global "${gm[0]}"`);
    }
  }

  return violations;
}

export function checkAllBoundaries(rootDir = ROOT) {
  const files = walkTs(join(rootDir, 'src'));
  const violations = [];
  for (const f of files) {
    const rel = normalizePosix(relative(rootDir, f));
    const code = readFileSync(f, 'utf8');
    violations.push(...checkFileBoundaries(rel, code));
  }
  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const violations = checkAllBoundaries();
  if (violations.length > 0) {
    console.error('Boundary violations found:\n' + violations.map((v) => '  - ' + v).join('\n'));
    process.exit(1);
  }
  console.log('check-boundaries: OK');
}
