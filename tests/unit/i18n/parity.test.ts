// spec: LOCALIZATION §2.4 (i18n catalog key & placeholder parity)
import { describe, expect, it } from 'vitest';
import en from '../../../src/panel/i18n/en.json';
import pl from '../../../src/panel/i18n/pl.json';

function extractPlaceholders(str: string): string[] {
  const names = new Set<string>();
  const re = /\{([a-zA-Z0-9_]+)(?:,|\})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(str)) !== null) {
    names.add(m[1]!);
  }
  return [...names].sort();
}

describe('i18n catalog parity (en.json <-> pl.json)', () => {
  const enKeys = Object.keys(en).sort();
  const plKeys = Object.keys(pl).sort();

  it('has identical key sets', () => {
    expect(plKeys).toEqual(enKeys);
  });

  it('has non-empty values and identical placeholder variables for every key', () => {
    for (const key of enKeys) {
      const enVal = en[key as keyof typeof en];
      const plVal = pl[key as keyof typeof pl];
      expect(enVal.trim().length, `en.${key} empty`).toBeGreaterThan(0);
      expect(plVal.trim().length, `pl.${key} empty`).toBeGreaterThan(0);
      expect(extractPlaceholders(plVal), `placeholder mismatch for ${key}`).toEqual(extractPlaceholders(enVal));
    }
  });

  it('has Polish plural forms one/few/many/other whenever en has plural', () => {
    for (const key of enKeys) {
      const enVal = en[key as keyof typeof en];
      const plVal = pl[key as keyof typeof pl];
      if (enVal.includes(', plural,')) {
        expect(plVal, `pl.${key} missing plural`).toContain(', plural,');
        for (const form of ['one {', 'few {', 'many {', 'other {']) {
          expect(plVal, `pl.${key} missing ${form}`).toContain(form);
        }
      }
    }
  });
});
