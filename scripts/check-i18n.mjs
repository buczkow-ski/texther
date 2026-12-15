// spec: LOCALIZATION §2, §5, PLAN Phase 3
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function extractIcuPlaceholders(str) {
  const vars = new Set();
  let depth = 0;
  let i = 0;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '{') {
      depth++;
      // capture top-level or nested variable name at opening brace
      const rest = str.slice(i + 1);
      const m = rest.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:,|})/);
      if (m && m[1]) {
        // skip plural/select keyword forms like `one {` which have `{` after the word, not `,` or `}`
        vars.add(m[1]);
      }
    } else if (ch === '}') {
      depth--;
      if (depth < 0) return { vars, balanced: false };
    }
    i++;
  }
  return { vars, balanced: depth === 0 };
}

export function validateI18nCatalogs(en, pl) {
  const errors = [];
  const enKeys = Object.keys(en).sort();
  const plKeys = Object.keys(pl).sort();
  const enSet = new Set(enKeys);
  const plSet = new Set(plKeys);

  for (const k of enKeys) {
    if (!plSet.has(k)) errors.push(`Missing Polish translation for key "${k}"`);
  }
  for (const k of plKeys) {
    if (!enSet.has(k)) errors.push(`Extra Polish key not in en.json: "${k}"`);
  }

  for (const k of enKeys) {
    if (!plSet.has(k)) continue;
    const ev = en[k];
    const pv = pl[k];
    if (typeof ev !== 'string' || typeof pv !== 'string') {
      errors.push(`Key "${k}" must map to a string in both catalogs`);
      continue;
    }
    if (pv.trim().length === 0 && ev.trim().length > 0) {
      errors.push(`Empty Polish string for key "${k}"`);
    }
    const ep = extractIcuPlaceholders(ev);
    const pp = extractIcuPlaceholders(pv);
    if (!ep.balanced) errors.push(`Unbalanced ICU braces in en.json key "${k}"`);
    if (!pp.balanced) errors.push(`Unbalanced ICU braces in pl.json key "${k}"`);
    const eList = [...ep.vars].sort().join(',');
    const pList = [...pp.vars].sort().join(',');
    if (eList !== pList) {
      errors.push(`Placeholder mismatch for "${k}": en=[${eList}] vs pl=[${pList}]`);
    }
    if (/plural\s*,/.test(pv)) {
      // Polish plural messages must include other and at least one of one/few/many
      if (!/\bother\s*\{/.test(pv)) {
        errors.push(`Polish plural "${k}" is missing required "other {...}" branch`);
      }
    }
  }

  return errors;
}

export function checkI18nFiles(rootDir = ROOT) {
  const enPath = join(rootDir, 'src', 'panel', 'i18n', 'en.json');
  const plPath = join(rootDir, 'src', 'panel', 'i18n', 'pl.json');
  if (!existsSync(enPath) && !existsSync(plPath)) {
    return [];
  }
  if (!existsSync(enPath) || !existsSync(plPath)) {
    return ['Both src/panel/i18n/en.json and src/panel/i18n/pl.json must exist'];
  }
  const en = JSON.parse(readFileSync(enPath, 'utf8'));
  const pl = JSON.parse(readFileSync(plPath, 'utf8'));
  return validateI18nCatalogs(en, pl);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const errors = checkI18nFiles();
  if (errors.length > 0) {
    console.error('i18n check failed:\n' + errors.map((e) => '  - ' + e).join('\n'));
    process.exit(1);
  }
  console.log('check-i18n: OK');
}
