// spec: ARCHITECTURE §5, FEATURES §P.1-§P.6, MCP_INTEGRATION §4.2-§4.4 (Main Panel App shell with MCP modal & command bus wiring)
import { type EventBus } from '../bridge/bus-events';
import { type HelperApi } from '../bridge/helper-api';
import { type HostClient } from '../bridge/host-api';
import { type HostCapabilities } from '../bridge/host-types';
import { createSettingsStore, type SettingsStore } from '../bridge/storage/settings-store';
import { type AppPaths, type FileSystem, type KvFileStore } from '../bridge/storage/types';
import {
  createDefaultLayout,
  validateLayout,
  type SplitLayoutState,
} from '../core/layout/split';
import { type McpActivityEntry } from '../core/mcp/types';
import { DEFAULT_TAB_ORDER, type TabId } from '../core/model/ids';
import { createUndoHistory } from '../core/undo/history';
import { createI18n, resolveLocale, type I18n } from './i18n/index';
import { getRegisteredTabs } from './modules/registry';
import { type ToolContext } from './modules/types';
import { createBusyIndicator } from './shell/busy-indicator';
import {
  checkMissingOnboardingModels,
  openFirstRunModelsModal,
  type FirstRunModalHandle,
} from './shell/first-run-models';
import { attachPanelKeyboard } from './shell/keyboard';
import { promptMcpClientApproval, promptMcpDestructiveConfirm } from './shell/mcp-approval';
import { openSettingsModal, type SettingsModalHandle, type SettingsSection } from './shell/settings-modal';
import { createSplitView, type SplitTabHost } from './shell/split-view';
import { createTabBar } from './shell/tab-bar';
import { applyThemeFromSettings, syncPremiereTheme } from './shell/theme';
import { createToastHost } from './shell/toasts';

export interface PanelAppOptions {
  rootEl: HTMLElement;
  host: HostClient;
  helper: HelperApi;
  store: KvFileStore;
  fs: FileSystem;
  paths: AppPaths;
  bus: EventBus;
  platform: 'win' | 'mac';
  hostUiLocale: string;
  pseudoLocale?: boolean;
  tabs?: SplitTabHost[];
  getMcpActivity?: () => McpActivityEntry[];
  onUndoMcpEntry?: (id: string) => Promise<void>;
  getApprovedClients?: () => string[];
  onRevokeClient?: (name: string) => Promise<void>;
  pickModelFile?: (title: string) => Promise<string | null>;
}

export interface PanelAppHandle {
  settings: SettingsStore;
  getLayout(): SplitLayoutState;
  getI18n(): I18n;
  selectTab(tab: TabId): void;
  openSettings(section?: SettingsSection): void;
  destroy(): void;
}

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

export async function mountPanelApp(opts: PanelAppOptions): Promise<PanelAppHandle> {
  const settings = createSettingsStore(opts.store, opts.bus);
  await settings.load();

  let caps: HostCapabilities = DEFAULT_CAPS;
  try {
    caps = await Promise.race([
      opts.host.call('app.caps'),
      new Promise<HostCapabilities>((_, reject) => setTimeout(() => reject(new Error('caps timeout')), 2500)),
    ]);
  } catch {
    // Fallback to default caps in offline/mock/busy host boot
  }

  const tabs = opts.tabs ?? getRegisteredTabs();
  const knownTabIds = tabs.map((t) => t.tabId);
  const rawLayout = await opts.store.readJson<unknown>('layout.json', () => createDefaultLayout(knownTabIds));
  let layout: SplitLayoutState = validateLayout(rawLayout, knownTabIds);

  const computeI18n = (): I18n => {
    const s = settings.all();
    const navLang = typeof navigator !== 'undefined' ? navigator.language : undefined;
    const loc = resolveLocale(s.ui.language, [opts.hostUiLocale, navLang]);
    return createI18n(loc, { pseudo: Boolean(opts.pseudoLocale) });
  };

  let i18n = computeI18n();
  const undo = createUndoHistory(20);

  // Local mirror of background MCP governance state (updated via bus events)
  let mcpActivity: McpActivityEntry[] = [];
  let mcpClients: string[] = [];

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

  const persistLayout = (next: SplitLayoutState): void => {
    layout = validateLayout(next, knownTabIds);
    void opts.store.writeJson('layout.json', layout);
    tabBar.update(layout, i18n);
    splitView.update(layout, i18n);
  };

  const selectTab = (tab: TabId): void => {
    const existing = layout.panes.find((p) => p.tab === tab);
    if (existing) {
      persistLayout({ ...layout, focused: existing.id });
      return;
    }
    const nextPanes = layout.panes.map((p) => (p.id === layout.focused ? { ...p, tab } : p));
    persistLayout({ ...layout, panes: nextPanes });
  };

  const reorderTab = (fromTab: TabId, toTab: TabId): void => {
    const order = [...layout.tabOrder];
    const fromIdx = order.indexOf(fromTab);
    const toIdx = order.indexOf(toTab);
    if (fromIdx === -1 || toIdx === -1) return;
    order.splice(fromIdx, 1);
    order.splice(toIdx, 0, fromTab);
    persistLayout({ ...layout, tabOrder: order });
  };

  const getContext = (): ToolContext => ({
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
    openTab: selectTab,
  });

  const emitAnyBus = opts.bus.emit as (type: string, payload: unknown) => void;
  let settingsModalHandle: SettingsModalHandle | null = null;
  let onboardingModalHandle: FirstRunModalHandle | null = null;
  let destroyed = false;

  const dismissOnboardingModal = (): void => {
    if (!onboardingModalHandle) return;
    const h = onboardingModalHandle;
    onboardingModalHandle = null;
    h.close();
  };

  const openSettings = (section?: SettingsSection): void => {
    dismissOnboardingModal();
    if (settingsModalHandle) {
      if (section) settingsModalHandle.selectSection(section);
      settingsModalHandle.focus();
      return;
    }
    settingsModalHandle = openSettingsModal({
      settings,
      i18n,
      platform: opts.platform,
      extensionRoot: opts.paths.extensionRoot,
      toast: toastHost.controller,
      ...(section ? { initialSection: section } : {}),
      bus: opts.bus,
      resolveI18n: computeI18n,
      helper: opts.helper,
      fs: opts.fs,
      paths: opts.paths,
      ...(opts.pickModelFile ? { pickModelFile: opts.pickModelFile } : {}),
      getMcpActivity: opts.getMcpActivity ?? (() => mcpActivity),
      onUndoMcpEntry:
        opts.onUndoMcpEntry ??
        (async (entryId) => {
          opts.bus.emit('com.texther.mcp.undo', { entryId });
        }),
      getApprovedClients: opts.getApprovedClients ?? (() => mcpClients),
      onRevokeClient:
        opts.onRevokeClient ??
        (async (clientName) => {
          opts.bus.emit('com.texther.mcp.revoke', { clientName });
        }),
      onResetLayout: () => persistLayout(createDefaultLayout(DEFAULT_TAB_ORDER)),
      onClose: () => {
        settingsModalHandle = null;
      },
    });
    emitAnyBus('com.texther.mcp.state.request', {});
  };

  const splitView = createSplitView({
    tabs,
    layout,
    i18n,
    getContext,
    onLayoutChange: persistLayout,
  });

  const tabBar = createTabBar({
    tabs,
    layout,
    i18n,
    onSelectTab: selectTab,
    onReorderTab: reorderTab,
    onStartDragTab: (tab) => splitView.setDraggingTab(tab),
    onEndDragTab: () => splitView.setDraggingTab(null),
    onOpenSearch: () => {
      opts.bus.emit('com.texther.searchbar.open', {});
      selectTab('search');
    },
    onOpenSettings: openSettings,
  });

  appEl.append(tabBar.el, busyHandle.bannerEl, busyHandle.glowLineEl, splitView.el, toastHost.el);
  tabBar.syncScroll();

  // B2: Background extension owns com.texther.command.run execution (no double execution!).
  // Panel reacts only to UI navigation events sent over the EventBus.
  const unsubSelectTab = opts.bus.on('com.texther.panel.selectTab', ({ tab }) => {
    selectTab(tab);
  });

  const unsubSearchOpen = opts.bus.on('com.texther.searchbar.open', () => {
    selectTab('search');
  });

  // Wire cross-extension MCP approval & destructive confirmation modals (C2)
  const activeApprovalIds = new Set<string>();
  const unsubApprovalReq = opts.bus.on('com.texther.mcp.approval.request', (req) => {
    if (activeApprovalIds.has(req.requestId)) return;
    activeApprovalIds.add(req.requestId);
    dismissOnboardingModal();
    emitAnyBus('com.texther.mcp.approval.ack', { requestId: req.requestId });
    void promptMcpClientApproval(
      {
        clientName: req.clientName,
        ...(req.clientVersion ? { clientVersion: req.clientVersion } : {}),
        toolName: req.toolName,
        permissionLevel: req.permissionLevel,
      },
      i18n,
    )
      .then((decision) => {
        opts.bus.emit('com.texther.mcp.approval.result', { requestId: req.requestId, decision });
      })
      .finally(() => {
        activeApprovalIds.delete(req.requestId);
      });
  });

  const activeDestructiveIds = new Set<string>();
  const unsubDestructiveReq = opts.bus.on('com.texther.mcp.destructive.request', (req) => {
    if (activeDestructiveIds.has(req.requestId)) return;
    activeDestructiveIds.add(req.requestId);
    dismissOnboardingModal();
    emitAnyBus('com.texther.mcp.destructive.ack', { requestId: req.requestId });
    void promptMcpDestructiveConfirm(
      {
        clientName: req.clientName,
        toolName: req.toolName,
        summary: req.summary,
      },
      i18n,
    )
      .then((confirmed) => {
        opts.bus.emit('com.texther.mcp.destructive.result', { requestId: req.requestId, confirmed });
      })
      .finally(() => {
        activeDestructiveIds.delete(req.requestId);
      });
  });

  const unsubActivity = opts.bus.on('com.texther.mcp.activity.changed', ({ entries }) => {
    mcpActivity = entries;
  });

  const unsubClients = opts.bus.on('com.texther.mcp.clients.changed', ({ clients }) => {
    mcpClients = clients;
  });

  const unsubSettings = settings.subscribe('ui', (s) => {
    applyThemeFromSettings(s);
    busyHandle.setMode(s.ui.busyIndicator);
    toastHost.setDefaultDuration(s.ui.toastDurationMs);
    const nextI18n = computeI18n();
    if (nextI18n.locale !== i18n.locale) {
      i18n = nextI18n;
      busyHandle.setI18n(i18n);
      toastHost.setI18n(i18n);
      tabBar.update(layout, i18n);
      splitView.notifyLocaleChanged(i18n);
      settingsModalHandle?.setI18n(i18n);
    }
  });

  // Notify background that panel listeners are mounted so buffered MCP prompts and current state are delivered
  emitAnyBus('com.texther.panel.ready', {});
  emitAnyBus('com.texther.mcp.state.request', {});

  // First-launch onboarding popup: invite user to install all 3 offline AI models in Settings -> Models
  void (async () => {
    try {
      const onboarding = await opts.store.readJson<{ modelsPromptSeen?: boolean }>(
        'onboarding.json',
        () => ({}),
      );
      if (destroyed || onboarding.modelsPromptSeen) return;
      const missingModelIds = await checkMissingOnboardingModels({
        helper: opts.helper,
        fs: opts.fs,
        paths: opts.paths,
      });
      if (destroyed) return;
      if (missingModelIds.length === 0) {
        await opts.store.writeJson('onboarding.json', { modelsPromptSeen: true });
        return;
      }
      if (settingsModalHandle || activeApprovalIds.size > 0 || activeDestructiveIds.size > 0) return;
      const markSeen = (): void => {
        onboardingModalHandle = null;
        void opts.store.writeJson('onboarding.json', { modelsPromptSeen: true }).catch(() => {});
      };
      onboardingModalHandle = openFirstRunModelsModal({
        i18n,
        missingModelIds,
        onGoToModels: () => {
          markSeen();
          openSettings('models');
        },
        onDismiss: markSeen,
      });
    } catch {
      // Never block panel startup if onboarding check fails
    }
  })();

  const detachKeyboard = attachPanelKeyboard({
    onOpenSearch: () => {
      opts.bus.emit('com.texther.searchbar.open', {});
      selectTab('search');
    },
    onOpenSettings: openSettings,
    onUndo: () => {
      void undo.undo();
    },
    onRedo: () => {
      void undo.redo();
    },
    onSelectTabIndex: (idx) => {
      const visibleOrder = layout.tabOrder.filter((t) => !layout.hiddenTabs.includes(t));
      const target = visibleOrder[idx];
      if (target) selectTab(target);
    },
  });

  return {
    settings,
    getLayout: () => layout,
    getI18n: () => i18n,
    selectTab,
    openSettings,
    destroy() {
      destroyed = true;
      detachKeyboard();
      unsubSettings();
      unsubSearchOpen();
      unsubSelectTab();
      unsubApprovalReq();
      unsubDestructiveReq();
      unsubActivity();
      unsubClients();
      stopThemeSync();
      onboardingModalHandle?.close();
      settingsModalHandle?.close();
      tabBar.destroy();
      splitView.destroy();
      busyHandle.destroy();
      toastHost.destroy();
    },
  };
}
