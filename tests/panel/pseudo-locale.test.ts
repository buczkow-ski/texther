// spec: LOCALIZATION §2.4 (Pseudo-locale smoke test)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import emptyScenario from '../../src/bridge/mock/scenarios/empty.json';
import { mountPanelApp } from '../../src/panel/app';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

describe('Pseudo-locale smoke test', () => {
  it('wraps every rendered tab label in pseudo-locale brackets', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);

    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: emptyScenario as unknown as MockScenario,
    });

    const app = await mountPanelApp({
      rootEl: root,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: 'win',
      hostUiLocale: 'en_US',
      pseudoLocale: true,
    });

    const labels = [...root.querySelectorAll('.tx-tab__label')].map((el) => el.textContent ?? '');
    expect(labels.length).toBeGreaterThan(5);
    for (const lbl of labels) {
      expect(lbl.startsWith('[')).toBe(true);
      expect(lbl.endsWith(']')).toBe(true);
    }

    app.destroy();
    root.remove();
  });
});
