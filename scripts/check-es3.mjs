// spec: ARCHITECTURE §3.5, PLAN Phase 2
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const FORBIDDEN_PATTERNS = [
  { name: 'let/const declaration', re: /\b(?:let|const)\b/ },
  { name: 'arrow function', re: /=>/ },
  { name: 'template literal', re: /`/ },
  { name: 'ES5 getter/setter', re: /(?:^|[{,\s])(?:get|set)\s+[A-Za-z_$][\w$]*\s*\(/ },
  { name: 'trailing comma in literal', re: /,\s*[}\]]/ },
  {
    name: 'unquoted ES3 reserved word as object property key',
    re: /[{,]\s*(?:abstract|boolean|break|byte|case|catch|char|class|const|continue|debugger|default|delete|do|double|else|enum|export|extends|false|final|finally|float|for|function|goto|if|implements|import|in|instanceof|int|interface|long|native|new|null|package|private|protected|public|return|short|static|super|switch|synchronized|this|throw|throws|transient|true|try|typeof|var|void|volatile|while|with)\s*:/,
  },
];

const NUL_REGEX_RULE = {
  name: 'NUL escape in RegExp literal (breaks Adobe ExtendScript parser)',
  re: /(?:\\u0000|\\x00)/,
};

const UNGUARDED_ARRAY_METHODS_RE = /\.(?:forEach|map|filter|reduce|some|every)\s*\(/;

const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'in',
  'instanceof',
  'typeof',
  'void',
  'delete',
  'new',
  'do',
  'else',
]);

/**
 * Single-pass scanner that strips comments, string literals, and RegExp literals,
 * while also inspecting encountered RegExp literals for ExtendScript-breaking NUL escapes.
 */
function scanAndStrip(code) {
  const out = [];
  let hasNulInRegex = false;
  let i = 0;
  const n = code.length;
  let lastSig = '';
  let lastIdent = '';

  const canStartRegex = () => {
    if (!lastSig) return true;
    if ('(,=[!&|?:;{}+-*%^~<>'.includes(lastSig)) return true;
    if (REGEX_PREV_KEYWORDS.has(lastIdent)) return true;
    return false;
  };

  while (i < n) {
    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : '';

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && code[i] !== '\n' && code[i] !== '\r') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      out.push(' ');
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n' || code[i] === '\r') out.push(code[i]);
        i++;
      }
      if (i < n) i += 2;
      continue;
    }

    // String literals
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out.push(quote, quote);
      i++;
      while (i < n && code[i] !== quote) {
        if (code[i] === '\\' && i + 1 < n) {
          i += 2;
        } else if (code[i] === '\n' || code[i] === '\r') {
          break;
        } else {
          i++;
        }
      }
      if (i < n && code[i] === quote) i++;
      lastSig = quote;
      lastIdent = '';
      continue;
    }

    // RegExp literal
    if (ch === '/' && canStartRegex()) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && code[j] !== '\n' && code[j] !== '\r') {
        if (code[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (code[j] === '[') {
          inClass = true;
        } else if (code[j] === ']') {
          inClass = false;
        } else if (code[j] === '/' && !inClass) {
          closed = true;
          break;
        }
        j++;
      }
      if (closed) {
        const body = code.slice(i + 1, j);
        if (NUL_REGEX_RULE.re.test(body)) {
          hasNulInRegex = true;
        }
        j++; // consume closing /
        while (j < n && /[a-z]/i.test(code[j])) j++;
        out.push('/(?:)/');
        i = j;
        lastSig = '/';
        lastIdent = '';
        continue;
      }
    }

    // Identifiers
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(code[j])) j++;
      const ident = code.slice(i, j);
      out.push(ident);
      lastSig = ident[ident.length - 1];
      lastIdent = ident;
      i = j;
      continue;
    }

    out.push(ch);
    if (!/\s/.test(ch)) {
      lastSig = ch;
      lastIdent = '';
    }
    i++;
  }

  return { stripped: out.join(''), hasNulInRegex };
}

/**
 * Validate a single ExtendScript source string against strict ES3 rules.
 * @param {string} code
 * @param {string} label
 * @returns {string[]} errors
 */
export function validateEs3Source(code, label = '<inline>') {
  const errors = [];
  const normalized = code.replace(/^\uFEFF/, '');
  // 1. Acorn ES3 parse
  try {
    acorn.parse(normalized, { ecmaVersion: 3, allowReserved: false, sourceType: 'script' });
  } catch (err) {
    errors.push(`${label}: acorn ES3 parse error: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Regex guards on comment/string/regex-stripped source
  const { stripped, hasNulInRegex } = scanAndStrip(normalized);
  if (hasNulInRegex) {
    errors.push(`${label}: forbidden ES5+ construct (${NUL_REGEX_RULE.name})`);
  }
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(stripped)) {
      errors.push(`${label}: forbidden ES5+ construct (${rule.name})`);
    }
  }
  if (UNGUARDED_ARRAY_METHODS_RE.test(stripped)) {
    errors.push(`${label}: avoid ES5 Array methods (.forEach/.map/.filter/.reduce) in ExtendScript; use explicit for loops`);
  }

  return errors;
}

export function checkAllJsx(rootDir = ROOT) {
  const errors = [];
  const vendorDir = join(rootDir, 'jsx', 'vendor');
  if (existsSync(vendorDir)) {
    const vendorFiles = readdirSync(vendorDir)
      .filter((f) => f.endsWith('.js') || f.endsWith('.jsx'))
      .sort();
    for (const f of vendorFiles) {
      const full = join(vendorDir, f);
      errors.push(...validateEs3Source(readFileSync(full, 'utf8'), relative(rootDir, full).replace(/\\/g, '/')));
    }
  }
  const srcDir = join(rootDir, 'jsx', 'src');
  if (existsSync(srcDir)) {
    const files = readdirSync(srcDir)
      .filter((f) => f.endsWith('.jsx'))
      .sort();
    for (const f of files) {
      const full = join(srcDir, f);
      errors.push(...validateEs3Source(readFileSync(full, 'utf8'), relative(rootDir, full).replace(/\\/g, '/')));
    }
  }
  const bundle = join(rootDir, 'dist', 'cep', 'jsx', 'texther.jsx');
  if (existsSync(bundle)) {
    errors.push(...validateEs3Source(readFileSync(bundle, 'utf8'), 'dist/cep/jsx/texther.jsx'));
  }
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const errors = checkAllJsx();
  if (errors.length > 0) {
    console.error('ES3 check failed:\n' + errors.map((e) => '  - ' + e).join('\n'));
    process.exit(1);
  }
  console.log('check-es3: OK');
}
