// spec: ARCHITECTURE §5, LOCALIZATION §2.5 (Mounts all 13 tabs / 19 tools & switches EN <-> PL live)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import { DEFAULT_TAB_ORDER } from '../../src/core/model/ids';
import { mountPanelApp } from '../../src/panel/app';
import { ALL_TOOL_MODULES } from '../../src/panel/modules/registry';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

describe('All 13 panel tabs / 19 tool modules integration', () => {
  it('registers all 19 tools and mounts every tab cleanly in EN and PL', async () => {
    expect(ALL_TOOL_MODULES.length).toBe(19);

    const root = document.createElement('div');
    document.body.appendChild(root);
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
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
    });

    for (const tabId of DEFAULT_TAB_ORDER) {
      app.selectTab(tabId);
      expect(app.getLayout().panes[0]?.tab).toBe(tabId);
      expect(root.querySelector('.tx-pane__content')?.children.length).toBeGreaterThan(0);
    }

    await app.settings.set('ui.language', 'pl');
    expect(app.getI18n().locale).toBe('pl');
    expect(root.querySelector('.tx-tab[data-tab="scanner"]')?.textContent).toContain('Skaner');

    app.destroy();
    root.remove();
  });
});
