// spec: UI_DESIGN §2, PLAN Phase 0 & 3
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HEX_COLOR_RE = /#[0-9a-fA-F]{3,8}\b/g;

function walkCss(dir, out = []) {
  try {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) walkCss(full, out);
      else if (entry.endsWith('.css')) out.push(full);
    }
  } catch {
    // ignore missing dir
  }
  return out;
}

export function checkCssTokens(rootDir = ROOT) {
  const files = walkCss(join(rootDir, 'src'));
  const violations = [];
  for (const f of files) {
    const rel = relative(rootDir, f).replace(/\\/g, '/');
    if (rel === 'src/panel/styles/tokens.css') continue;
    const raw = readFileSync(f, 'utf8');
    const withoutComments = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    const lines = withoutComments.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const matches = line.match(HEX_COLOR_RE);
      if (matches) {
        violations.push(`${rel}:${idx + 1}: raw hex colour literal (${matches.join(', ')}) — use CSS custom properties from tokens.css`);
      }
    });
  }
  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const violations = checkCssTokens();
  if (violations.length > 0) {
    console.error('CSS token violations:\n' + violations.map((v) => '  - ' + v).join('\n'));
    process.exit(1);
  }
  console.log('check-css-tokens: OK');
}
