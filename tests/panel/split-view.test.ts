// spec: FEATURES §P.2, LOCALIZATION §2.5 (Split View UI + live EN<->PL switching without reload)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import { type SplitLayoutState } from '../../src/core/layout/split';
import { mountPanelApp } from '../../src/panel/app';
import { createI18n } from '../../src/panel/i18n/index';
import { type ToolContext } from '../../src/panel/modules/types';
import { createSplitView, type SplitTabHost } from '../../src/panel/shell/split-view';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

describe('PanelApp shell & Split View', () => {
  it('mounts tabs, switches tabs, and re-renders live when language changes to Polish', async () => {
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

    expect(app.getI18n().locale).toBe('en');
    const firstTab = root.querySelector('.tx-tab[data-tab="transcribe"]') as HTMLButtonElement;
    expect(firstTab.textContent).toContain('Transcribe');

    app.selectTab('transcribe');
    expect(app.getLayout().panes[0]?.tab).toBe('transcribe');

    await app.settings.set('ui.language', 'pl');
    expect(app.getI18n().locale).toBe('pl');
    const plTab = root.querySelector('.tx-tab[data-tab="transcribe"]') as HTMLButtonElement;
    expect(plTab.textContent).toContain('Transkrypcja');

    app.destroy();
    root.remove();
  });

  it('patches pane focus and gutter drag in place without destroying DOM, re-firing onVisible, or persisting per mousemove', () => {
    const i18n = createI18n('en');
    const onVisibleA = vi.fn();
    const onVisibleB = vi.fn();
    let inputInPaneB!: HTMLInputElement;

    const tabs: SplitTabHost[] = [
      {
        tabId: 'transcribe',
        titleKey: 'tab.transcribe',
        icon: 'waveform-text',
        mount(el) {
          const btn = document.createElement('button');
          btn.textContent = 'A';
          el.appendChild(btn);
          return { unmount() {}, onVisible: onVisibleA };
        },
      },
      {
        tabId: 'notes',
        titleKey: 'tab.notes',
        icon: 'notebook',
        mount(el) {
          inputInPaneB = document.createElement('input');
          inputInPaneB.value = 'keep-me';
          el.appendChild(inputInPaneB);
          return { unmount() {}, onVisible: onVisibleB };
        },
      },
    ];

    let layout: SplitLayoutState = {
      version: 1,
      kind: 'cols-2',
      panes: [
        { id: 'p1', tab: 'transcribe' },
        { id: 'p2', tab: 'notes' },
      ],
      ratios: { col: 0.5, row: 0.5 },
      focused: 'p1',
      tabOrder: ['transcribe', 'notes'],
      hiddenTabs: [],
    };

    const onLayoutChange = vi.fn((next: SplitLayoutState) => {
      layout = next;
      view.update(next, i18n);
    });

    const view = createSplitView({
      tabs,
      layout,
      i18n,
      getContext: () => ({}) as ToolContext,
      onLayoutChange,
    });
    document.body.appendChild(view.el);

    const pane1 = view.el.querySelector<HTMLElement>('.tx-pane[data-pane-id="p1"]')!;
    const pane2 = view.el.querySelector<HTMLElement>('.tx-pane[data-pane-id="p2"]')!;
    expect(pane1.dataset['focused']).toBe('true');
    expect(pane1.getAttribute('aria-selected')).toBe('true');
    expect(pane2.dataset['focused']).toBe('false');
    expect(pane2.getAttribute('aria-selected')).toBe('false');

    // Focusing pane 2 via mousedown must NOT rebuild DOM or fire onVisible
    pane2.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(onLayoutChange).toHaveBeenCalledTimes(1);
    expect(view.el.querySelector('.tx-pane[data-pane-id="p1"]')).toBe(pane1);
    expect(view.el.querySelector('.tx-pane[data-pane-id="p2"]')).toBe(pane2);
    expect(inputInPaneB.isConnected).toBe(true);
    expect(pane1.dataset['focused']).toBe('false');
    expect(pane1.getAttribute('aria-selected')).toBe('false');
    expect(pane2.dataset['focused']).toBe('true');
    expect(pane2.getAttribute('aria-selected')).toBe('true');
    expect(onVisibleA).not.toHaveBeenCalled();
    expect(onVisibleB).not.toHaveBeenCalled();

    // Dragging column gutter updates styles live in place and calls onLayoutChange only once on mouseup
    onLayoutChange.mockClear();
    view.el.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 400,
        bottom: 300,
        width: 400,
        height: 300,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const gutter = view.el.querySelector<HTMLElement>('.tx-gutter--col')!;
    gutter.dispatchEvent(new MouseEvent('mousedown', { clientX: 200 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 240 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 280 }));

    expect(onLayoutChange).not.toHaveBeenCalled();
    expect(view.el.querySelector('.tx-pane[data-pane-id="p1"]')).toBe(pane1);
    expect(pane1.style.width).toBe('70%');
    expect(pane2.style.left).toBe('70%');
    expect(pane2.style.width).toBe('30%');

    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 280 }));
    expect(onLayoutChange).toHaveBeenCalledTimes(1);
    expect(layout.ratios.col).toBeCloseTo(0.7, 2);
    expect(inputInPaneB.isConnected).toBe(true);

    view.destroy();
    view.el.remove();
  });

  it('emits panel.ready and mcp.state.request on boot so late-opening panel receives current MCP state', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);

    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });

    const receivedEvents: string[] = [];
    const onAnyBus = bridge.bus.on as (type: string, handler: (payload: unknown) => void) => () => void;
    const unsubReady = onAnyBus('com.texther.panel.ready', () => {
      receivedEvents.push('panel.ready');
    });
    const unsubReq = onAnyBus('com.texther.mcp.state.request', () => {
      receivedEvents.push('mcp.state.request');
      bridge.bus.emit('com.texther.mcp.clients.changed', { clients: ['claude-code'] });
      bridge.bus.emit('com.texther.mcp.activity.changed', {
        entries: [
          {
            id: 'e1',
            timestamp: '2026-01-01T00:00:00Z',
            clientName: 'claude-code',
            tool: 'inspect_timeline',
            summary: 'Inspected',
            ok: true,
            undoable: false,
          },
        ],
      });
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

    expect(receivedEvents).toContain('panel.ready');
    expect(receivedEvents).toContain('mcp.state.request');

    // Opening Settings -> AI & MCP should show the clients & activity delivered via handshake
    app.openSettings();
    const mcpTab = [...document.querySelectorAll('.tx-settings__nav .tx-segmented__btn')].find(
      (b) => b.textContent === 'AI & MCP',
    ) as HTMLButtonElement;
    mcpTab.click();
    expect(document.querySelector('.tx-modal')?.textContent).toContain('claude-code');
    expect(document.querySelector('.tx-modal')?.textContent).toContain('inspect_timeline');

    unsubReady();
    unsubReq();
    app.destroy();
    root.remove();
  });

  it('shows first-launch AI models modal when models are missing, opens Settings -> Models on click, and does not repeat', async () => {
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
      hostUiLocale: 'pl_PL',
    });

    // MockHelper defaults to whisper-large-v3-q5_0 missing -> onboarding modal appears in Polish
    await vi.waitFor(() => {
      const onboardingEl = document.querySelector('[data-onboarding-modal="models"]');
      expect(onboardingEl).toBeTruthy();
      expect(onboardingEl?.textContent).toContain('Witaj w Texther');
      expect(onboardingEl?.textContent).toContain('Silero VAD v5.1.2');
    });

    // Clicking primary CTA opens Settings directly on the Models tab and persists modelsPromptSeen
    const goBtn = document.querySelector(
      '[data-onboarding-modal="models"] .tx-modal__footer .tx-btn--primary',
    ) as HTMLButtonElement;
    goBtn.click();

    await vi.waitFor(() => {
      expect(document.querySelector('[data-onboarding-modal="models"]')).toBeNull();
      const activeNav = document.querySelector('.tx-settings__nav .tx-segmented__btn[aria-selected="true"]');
      expect(activeNav?.textContent).toBe('Modele');
      expect(document.querySelectorAll('.tx-model-card').length).toBe(3);
    });

    const persisted = await bridge.store.readJson<{ modelsPromptSeen?: boolean }>('onboarding.json', () => ({}));
    expect(persisted.modelsPromptSeen).toBe(true);
    app.destroy();

    // Second launch with modelsPromptSeen=true must NOT show the onboarding popup again
    const app2 = await mountPanelApp({
      rootEl: root,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: 'win',
      hostUiLocale: 'pl_PL',
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('[data-onboarding-modal="models"]')).toBeNull();

    app2.destroy();
    root.remove();
  });
});
