// spec: PLAN Phase 0, ARCHITECTURE §2.2
import { describe, expect, it } from 'vitest';
import { checkAllBoundaries, checkFileBoundaries } from '../../scripts/check-boundaries.mjs';

describe('ARCHITECTURE §2.2 import boundaries', () => {
  it('all workspace files respect layer boundaries', () => {
    expect(checkAllBoundaries()).toEqual([]);
  });

  it('rejects src/core importing from src/bridge', () => {
    const bad = checkFileBoundaries('src/core/sample.ts', `import { createBridge } from '../bridge/index';`);
    expect(bad.length).toBeGreaterThan(0);
  });

  it('rejects src/core importing Node built-ins or referencing DOM globals', () => {
    const badNode = checkFileBoundaries('src/core/sample.ts', `import fs from 'node:fs';`);
    expect(badNode.length).toBeGreaterThan(0);
    const badDom = checkFileBoundaries('src/core/sample.ts', `export const x = () => window.location.href;`);
    expect(badDom.length).toBeGreaterThan(0);
  });

  it('rejects src/panel importing bridge CEP adapter internals directly', () => {
    const bad = checkFileBoundaries(
      'src/panel/app.ts',
      `import { CepHost } from '../bridge/cep/cep-host';`,
    );
    expect(bad.length).toBeGreaterThan(0);
  });
});
