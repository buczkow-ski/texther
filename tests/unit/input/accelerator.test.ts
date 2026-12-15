// spec: ARCHITECTURE §4.6, PLAN Phase 1
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatAcceleratorForPlatform, parseAccelerator } from '../../../src/core/input/accelerator';

interface Fixture {
  valid: { input: string; canonical: string }[];
  invalid: string[];
}

const fixture = JSON.parse(
  readFileSync(resolve(__dirname, '../../fixtures/accelerators.json'), 'utf8'),
) as Fixture;

describe('ARCHITECTURE §4.6 accelerator parser', () => {
  it('has >= 60 test cases in shared fixture', () => {
    expect(fixture.valid.length + fixture.invalid.length).toBeGreaterThanOrEqual(60);
  });

  it('parses all valid accelerators and canonicalizes modifiers', () => {
    for (const entry of fixture.valid) {
      const res = parseAccelerator(entry.input);
      expect(res.ok, `expected valid: ${entry.input}`).toBe(true);
      if (res.ok) {
        expect(res.value.canonical).toBe(entry.canonical);
      }
    }
  });

  it('rejects all invalid accelerators', () => {
    for (const bad of fixture.invalid) {
      const res = parseAccelerator(bad);
      expect(res.ok, `expected invalid: "${bad}"`).toBe(false);
    }
  });

  it('formats platform glyphs for macOS and Windows', () => {
    const parsed = parseAccelerator('Ctrl+Opt+Shift+Cmd+Space');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(formatAcceleratorForPlatform(parsed.value, 'mac')).toBe('⌃⌥⇧⌘Space');
      expect(formatAcceleratorForPlatform(parsed.value, 'win')).toBe('Ctrl+Alt+Shift+Win+Space');
    }
  });
});
