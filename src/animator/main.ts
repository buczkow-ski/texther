// spec: ARCHITECTURE §2, FEATURES §16-§19 (Floating Modeless Animator extension hosting Ease, Ramp, Anchor, Transfer)
import '../panel/styles/tokens.css';
import '../panel/styles/base.css';
import '../panel/styles/components.css';
import '../panel/styles/shell.css';
import '../panel/modules/animator/animator.css';

import { type EventBus } from '../bridge/bus-events';
import { createCepBridge, isCepEnvironment } from '../bridge/cep-bridge';
import { type HelperApi } from '../bridge/helper-api';
import { type HostClient } from '../bridge/host-api';
import { type HostCapabilities } from '../bridge/host-types';
import { createSettingsStore, type SettingsStore } from '../bridge/storage/settings-store';
import { type AppPaths, type FileSystem, type KvFileStore } from '../bridge/storage/types';
import { type AnimatorTab } from '../core/model/ids';
import { createUndoHistory } from '../core/undo/history';
import { createI18n, resolveLocale, type I18n } from '../panel/i18n/index';
import { animatorTabHost, mountAnimatorModule } from '../panel/modules/animator/index';
import { type ToolContext } from '../panel/modules/types';
import { createBusyIndicator } from '../panel/shell/busy-indicator';
import { applyThemeFromSettings, syncPremiereTheme } from '../panel/shell/theme';
import { createToastHost } from '../panel/shell/toasts';

export interface AnimatorWindowOptions {
  rootEl: HTMLElement;
  host: HostClient;
  helper: HelperApi;
  store: KvFileStore;
  fs: FileSystem;
  paths: AppPaths;
  bus: EventBus;
  platform: 'win' | 'mac';
  hostUiLocale: string;
  initialTab?: AnimatorTab;
  pseudoLocale?: boolean;
}

export interface AnimatorWindowHandle {
  settings: SettingsStore;
  getI18n(): I18n;
  destroy(): void;
}

const VALID_TABS: readonly AnimatorTab[] = ['ease', 'ramp', 'anchor', 'transfer'];

const DEFAULT_CAPS: HostCapabilities = {
  premiereVersion: '25.0.0',
  qe: true,
  exportFramePng: true,
  razor: true,
  trackItemDisabled: true,
  trackIsSolo: true,
  captionsCreate: true,
  captionsRead: true,
  mogrtImport: true,
  timeRemap: 'keys',
  interpolationTypes: true,
  bezierHandles: false,
  effectMatchNames: true,
  externalObject: false,
  probedAt: new Date().toISOString(),
};

function parseInitialTab(raw: string | null | undefined): AnimatorTab {
  if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
    return raw as AnimatorTab;
  }
  return 'ease';
}

export async function mountAnimatorWindow(opts: AnimatorWindowOptions): Promise<AnimatorWindowHandle> {
  const settings = createSettingsStore(opts.store, opts.bus);
  await settings.load();

  let caps: HostCapabilities = DEFAULT_CAPS;
  try {
    caps = await Promise.race([
      opts.host.call('app.caps'),
      new Promise<HostCapabilities>((_, reject) => setTimeout(() => reject(new Error('caps timeout')), 2500)),
    ]);
  } catch {
    // Fallback to default capabilities when host probe times out
  }

  const computeI18n = (): I18n => {
    const s = settings.all();
    const navLang = typeof navigator !== 'undefined' ? navigator.language : undefined;
    const loc = resolveLocale(s.ui.language, [opts.hostUiLocale, navLang]);
    return createI18n(loc, { pseudo: Boolean(opts.pseudoLocale) });
  };

  let i18n = computeI18n();
  const undo = createUndoHistory(20);

  const appEl = document.createElement('div');
  appEl.className = 'tx-app';
  opts.rootEl.innerHTML = '';
  opts.rootEl.appendChild(appEl);

  const toastHost = createToastHost(opts.bus, settings.all().ui.toastDurationMs, i18n);
  const busyHandle = createBusyIndicator({
    appEl,
    bus: opts.bus,
    toast: toastHost.controller,
    i18n,
    initialMode: settings.all().ui.busyIndicator,
  });

  applyThemeFromSettings(settings.all());
  const stopThemeSync = syncPremiereTheme();

  const contentEl = document.createElement('div');
  contentEl.className = 'tx-pane__content';
  contentEl.style.padding = 'var(--tx-space-5)';
  contentEl.style.flex = '1';
  contentEl.style.overflow = 'auto';

  appEl.append(busyHandle.bannerEl, busyHandle.glowLineEl, contentEl, toastHost.el);

  const ctx: ToolContext = {
    host: opts.host,
    helper: opts.helper,
    store: opts.store,
    settings,
    bus: opts.bus,
    busy: busyHandle.controller,
    toast: toastHost.controller,
    undo,
    caps,
    i18n,
    paths: opts.paths,
    fs: opts.fs,
    clock: { now: () => Date.now() },
  };

  const initialTab = parseInitialTab(opts.initialTab);
  const mounted =
    initialTab === 'ease'
      ? animatorTabHost.mount(contentEl, ctx)
      : mountAnimatorModule(contentEl, ctx, initialTab);

  const unsubSettings = settings.subscribe('ui', (s) => {
    applyThemeFromSettings(s);
    busyHandle.setMode(s.ui.busyIndicator);
    toastHost.setDefaultDuration(s.ui.toastDurationMs);
    const nextI18n = computeI18n();
    if (nextI18n.locale !== i18n.locale) {
      i18n = nextI18n;
      busyHandle.setI18n(i18n);
      toastHost.setI18n(i18n);
      mounted.onLocaleChanged?.(i18n);
    }
  });

  return {
    settings,
    getI18n: () => i18n,
    destroy() {
      unsubSettings();
      stopThemeSync();
      mounted.unmount();
      busyHandle.destroy();
      toastHost.destroy();
      opts.rootEl.innerHTML = '';
    },
  };
}

async function boot(): Promise<void> {
  const rootEl = document.getElementById('app');
  if (!rootEl) return;

  const params = new URLSearchParams(window.location.search);
  const initialTab = parseInitialTab(params.get('tab'));
  const pseudo = params.get('pseudo') === '1';

  if (isCepEnvironment() && params.get('mode') !== 'mock') {
    const bridge = createCepBridge();
    await mountAnimatorWindow({
      rootEl,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: bridge.env.platform,
      hostUiLocale: bridge.env.uiLocale,
      initialTab,
      pseudoLocale: pseudo,
    });
    return;
  }

  if (typeof __TEXTHER_DEMO__ !== 'undefined' && __TEXTHER_DEMO__) {
    const [{ createMockBridge }, { default: scenario }, { default: jsxBundle }] = await Promise.all([
      import('../bridge/index'),
      import('../bridge/mock/scenarios/keyframes.json'),
      import('../../dist/cep/jsx/texther.jsx?raw'),
    ]);
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: scenario as never,
      useLocalStorage: true,
      useBroadcastChannel: true,
    });
    await mountAnimatorWindow({
      rootEl,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: bridge.env.platform,
      hostUiLocale: navigator.language || 'en_US',
      initialTab,
      pseudoLocale: pseudo,
    });
  }
}

if (typeof document !== 'undefined' && document.getElementById('app')) {
  void boot().catch((err: unknown) => {
    const rootEl = document.getElementById('app');
    if (!rootEl) return;
    const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
    const pre = document.createElement('pre');
    pre.className = 'tx-card tx-mono tx-caption';
    pre.style.margin = '12px';
    pre.style.whiteSpace = 'pre-wrap';
    pre.textContent = `Texther Animator boot error:\n${msg}`;
    rootEl.innerHTML = '';
    rootEl.appendChild(pre);
  });
}
