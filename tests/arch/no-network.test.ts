// spec: PLAN Phase 0, ARCHITECTURE §1.4 privacy invariant
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..', '..');
const ALLOWED_PREFIXES = [
  'src/bridge/cep/helper-client.ts',
  'src/bridge/node/',
  'src/bridge/mock/',
];

const NETWORK_PATTERNS = [
  { name: 'fetch(', re: /\bfetch\s*\(/ },
  { name: 'XMLHttpRequest', re: /\bXMLHttpRequest\b/ },
  { name: 'new WebSocket(', re: /\bnew\s+WebSocket\s*\(/ },
  { name: 'http.request', re: /\bhttp\.request\b/ },
  { name: 'https:// URL', re: /https?:\/\// },
];

function walkTs(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkTs(full, out);
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

describe('ARCHITECTURE §1.4 no-network privacy guard', () => {
  it('contains no network calls outside approved localhost helper bridge modules', () => {
    const srcDir = join(ROOT, 'src');
    const files = walkTs(srcDir);
    const violations: string[] = [];

    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      if (ALLOWED_PREFIXES.some((p) => rel === p || rel.startsWith(p))) continue;
      const content = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\r\n]*/g, '');
      for (const pat of NETWORK_PATTERNS) {
        if (pat.re.test(content)) {
          violations.push(`${rel}: matched forbidden network pattern "${pat.name}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
