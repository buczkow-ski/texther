// spec: ARCHITECTURE §2, MCP_INTEGRATION §3.2, §4.2 (Production background extension: Helper lifecycle + MCP broker + command & deep-link router + Timer + Hotkeys/SmartPaste sync)
import { type BusEvents, type EventBus } from '../bridge/bus-events';
import { createCepBridge, getCsInterface, isCepEnvironment } from '../bridge/cep-bridge';
import { type HelperApi } from '../bridge/helper-api';
import { type HotkeyBinding, type McpRegistry } from '../bridge/helper-types';
import { type HostClient } from '../bridge/host-api';
import { createSettingsStore, type SettingsStore } from '../bridge/storage/settings-store';
import { type AppPaths, type FileSystem, type KvFileStore } from '../bridge/storage/types';
import { mcpToolError } from '../core/mcp/errors';
import { buildMcpManifest, type McpPermissionLevel } from '../core/mcp/tools';
import { type AppSettings } from '../core/settings/schema';
import {
  createEmptyTimerDb,
  validateTimerDb,
  type AdobeAppId,
  type TimerDb,
} from '../core/timer/model';
import {
  createTimerTrackerState,
  flushTimerTracker,
  markTrackerPersisted,
  setManualPause,
  tickTimerTracker,
  type TimerTrackerState,
} from '../core/timer/tracker';
import { createId } from '../core/util/ids';
import { createCommandDispatcher, type CommandDispatcher } from './command-dispatcher';
import { createHelperLifecycle, type HelperLifecycleHandle } from './helper-lifecycle';
import { type ApprovalOutcome } from './mcp/approval';
import { createMcpRouter, type McpRouter } from './mcp/router';
import { createBackgroundRouter, type BackgroundRouterHandle } from './router';
import { createBackgroundTimerService, type TimerServiceHandle } from './timer-service';

export interface BackgroundBridgeDeps {
  host: HostClient;
  helper: HelperApi;
  store: KvFileStore;
  fs: FileSystem;
  paths: AppPaths;
  bus: EventBus;
  env: {
    platform: 'win' | 'mac';
    uiLocale: string;
    extensionRoot: string;
  };
}

export interface BackgroundAppHandle {
  settings: SettingsStore;
  mcpRouter: McpRouter;
  dispatcher: CommandDispatcher;
  lifecycle: HelperLifecycleHandle;
  router: BackgroundRouterHandle;
  timer: TimerServiceHandle;
  destroy(): void;
}

function buildWireMcpRegistry(): McpRegistry {
  const manifest = buildMcpManifest('0.1.0');
  return {
    registryVersion: manifest.registryVersion,
    serverInfo: manifest.serverInfo,
    instructions: manifest.instructions,
    tools: [...manifest.tools],
    resources: [...manifest.resources],
    resourceTemplates: [...manifest.resourceTemplates],
    prompts: [...manifest.prompts],
  };
}

function buildHelperHotkeys(s: AppSettings): HotkeyBinding[] {
  const list: HotkeyBinding[] = [];
  if (s.hotkeys.searchbar.trim()) {
    list.push({
      id: 'searchbar',
      accelerator: s.hotkeys.searchbar.trim(),
      scope: 'premiere-foreground',
    });
  }
  for (const b of s.hotkeys.bindings) {
    if (b.id && b.accelerator.trim()) {
      list.push({ id: b.id, accelerator: b.accelerator.trim(), scope: b.scope });
    }
  }
  return list;
}

export async function bootBackgroundApp(
  bridge: BackgroundBridgeDeps,
  opts?: {
    approvalTimeoutMs?: number;
    openPanel?: () => void;
    openSearchBar?: () => void;
    openAnimator?: () => void;
    timerPollIntervalMs?: number;
  },
): Promise<BackgroundAppHandle> {
  // S6: 45s per modal ensures approval + destructive confirm (<=90s) stays below helper's 110s default wait
  const approvalTimeoutMs = opts?.approvalTimeoutMs ?? 45_000;
  const settings = createSettingsStore(bridge.store, bridge.bus);
  await settings.load();

  const emitAnyBus = bridge.bus.emit as (type: string, payload: unknown) => void;
  const onAnyBus = bridge.bus.on as (type: string, handler: (payload: unknown) => void) => () => void;

  const openPanel =
    opts?.openPanel ??
    (() => {
      try {
        getCsInterface()?.requestOpenExtension('com.texther.premiere.panel', '');
      } catch {
        // Not inside CEP host
      }
    });

  const openSearchBar =
    opts?.openSearchBar ??
    (() => {
      try {
        getCsInterface()?.requestOpenExtension('com.texther.premiere.searchbar', '');
      } catch {
        // Not inside CEP host
      }
    });

  const openAnimator =
    opts?.openAnimator ??
    (() => {
      try {
        getCsInterface()?.requestOpenExtension('com.texther.premiere.animator', '');
      } catch {
        // Not inside CEP host
      }
    });

  // Load persisted Timer DB & initialize pure tracker state machine
  const rawTimerDb = await bridge.store.readJson<unknown>('timer/db.json', () =>
    createEmptyTimerDb(bridge.env.uiLocale),
  );
  const validatedTimerDb = validateTimerDb(rawTimerDb);
  let timerDb: TimerDb = validatedTimerDb.ok
    ? validatedTimerDb.value
    : createEmptyTimerDb(bridge.env.uiLocale);
  let trackerState: TimerTrackerState = createTimerTrackerState(timerDb.sessions, Date.now());
  let focusedApp: AdobeAppId | 'other' = 'premiere';
  let latestIdleSec = 0;
  let timerWriteQueue: Promise<void> = Promise.resolve();

  const emitTimerState = (activeProjectKey?: string | null): void => {
    const resolvedKey =
      activeProjectKey !== undefined
        ? activeProjectKey
        : (trackerState.active?.projectKey ?? trackerState.lastActiveProjectKey);
    emitAnyBus('com.texther.timer.updated', {
      db: timerDb,
      activeProjectKey: resolvedKey,
      paused: trackerState.pausedManually,
      tracking: !trackerState.pausedManually && trackerState.active !== null,
    });
  };

  const persistTimerDbQueued = (snapshot: TimerDb): void => {
    timerWriteQueue = timerWriteQueue
      .then(() => bridge.store.writeJson('timer/db.json', snapshot))
      .catch(() => {
        // Avoid breaking future writes if a transient I/O error occurs
      });
  };

  const applyTimerAction = (action: 'start' | 'stop' | 'pause' | 'toggle'): void => {
    const nowMs = Date.now();
    const targetPaused =
      action === 'pause' || action === 'stop'
        ? true
        : action === 'start'
          ? false
          : !trackerState.pausedManually;
    const outcome = setManualPause(trackerState, targetPaused, nowMs);
    trackerState = outcome.state;
    timerDb = { ...timerDb, sessions: trackerState.sessions };
    if (outcome.shouldPersist) {
      trackerState = markTrackerPersisted(trackerState, nowMs);
      persistTimerDbQueued(timerDb);
    }
    emitTimerState();
  };

  const handleTimerTick = (projectId: string, elapsedMs: number): void => {
    const nowMs = Date.now();
    const safeElapsed = Math.max(0, Math.min(elapsedMs, 60_000));
    let addedProject = false;
    if (!timerDb.projects.some((p) => p.key === projectId)) {
      const projName = bridge.fs.basename(projectId) || projectId;
      timerDb = {
        ...timerDb,
        projects: [
          ...timerDb.projects,
          {
            key: projectId,
            name: projName,
            path: projectId,
            tagIds: [],
            archived: false,
            createdAt: new Date(nowMs).toISOString(),
          },
        ],
      };
      addedProject = true;
    }

    let outcome = tickTimerTracker(
      trackerState,
      {
        nowMs: !trackerState.active && safeElapsed > 0 ? nowMs - safeElapsed : nowMs,
        openProjectKey: projectId,
        focusedApp,
        idleSec: latestIdleSec,
      },
      timerDb.settings,
    );
    const openedNow = outcome.event === 'opened' || outcome.event === 'merged' || outcome.event === 'switched';
    if (openedNow && safeElapsed > 0 && outcome.state.active) {
      outcome = tickTimerTracker(
        outcome.state,
        {
          nowMs,
          openProjectKey: projectId,
          focusedApp,
          idleSec: latestIdleSec,
        },
        timerDb.settings,
      );
    }

    trackerState = outcome.state;
    timerDb = { ...timerDb, sessions: trackerState.sessions };

    if (
      addedProject ||
      openedNow ||
      outcome.shouldPersist ||
      outcome.event === 'closed' ||
      outcome.event === 'switched'
    ) {
      trackerState = markTrackerPersisted(trackerState, nowMs);
      persistTimerDbQueued(timerDb);
    }

    emitTimerState(projectId);
  };

  const unsubFocusForTimer = bridge.bus.on('com.texther.helper.event', (ev) => {
    if (ev.type === 'focus.changed') {
      focusedApp = ev.focus.app;
      latestIdleSec = ev.focus.idleSec;
    }
  });

  const unsubTimerToggle = onAnyBus('com.texther.timer.toggle', (raw) => {
    const payload = raw as { paused?: boolean } | null;
    if (typeof payload?.paused === 'boolean') {
      applyTimerAction(payload.paused ? 'pause' : 'start');
    } else {
      applyTimerAction('toggle');
    }
  });

  const unsubTimerDbChanged = onAnyBus('com.texther.timer.db.changed', (raw) => {
    const payload = raw as { db?: unknown } | null;
    if (!payload?.db) return;
    const validated = validateTimerDb(payload.db);
    if (validated.ok) {
      // Preserve live tracker sessions while adopting edited clients/projects/settings
      timerDb = {
        ...validated.value,
        sessions:
          trackerState.sessions.length > validated.value.sessions.length
            ? trackerState.sessions
            : validated.value.sessions,
      };
      emitTimerState();
    }
  });

  // Track pending approval & destructive prompts so a closed panel that boots after openPanel()
  // receives them as soon as it announces readiness ('com.texther.panel.ready').
  const pendingApprovals = new Map<
    string,
    { payload: BusEvents['com.texther.mcp.approval.request']; acked: boolean }
  >();
  const pendingDestructives = new Map<
    string,
    { payload: BusEvents['com.texther.mcp.destructive.request']; acked: boolean }
  >();

  const flushPendingPrompts = (): void => {
    for (const entry of pendingApprovals.values()) {
      if (!entry.acked) {
        bridge.bus.emit('com.texther.mcp.approval.request', entry.payload);
      }
    }
    for (const entry of pendingDestructives.values()) {
      if (!entry.acked) {
        bridge.bus.emit('com.texther.mcp.destructive.request', entry.payload);
      }
    }
  };

  const promptApprovalViaBus = (req: {
    clientName: string;
    clientVersion?: string;
    toolName: string;
    permissionLevel: McpPermissionLevel;
  }): Promise<ApprovalOutcome> =>
    new Promise((resolve) => {
      const requestId = createId('mcpapp');
      const payload: BusEvents['com.texther.mcp.approval.request'] = {
        requestId,
        clientName: req.clientName,
        ...(req.clientVersion ? { clientVersion: req.clientVersion } : {}),
        toolName: req.toolName,
        permissionLevel: req.permissionLevel,
      };
      let settled = false;
      const done = (decision: ApprovalOutcome): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingApprovals.delete(requestId);
        unsub();
        resolve(decision);
      };
      const unsub = bridge.bus.on('com.texther.mcp.approval.result', (res) => {
        if (res.requestId === requestId) done(res.decision);
      });
      const timer = setTimeout(() => done('deny'), approvalTimeoutMs);
      pendingApprovals.set(requestId, { payload, acked: false });
      openPanel();
      bridge.bus.emit('com.texther.mcp.approval.request', payload);
    });

  const promptDestructiveViaBus = (req: {
    clientName: string;
    toolName: string;
    summary: string;
  }): Promise<boolean> =>
    new Promise((resolve) => {
      const requestId = createId('mcpdst');
      const payload: BusEvents['com.texther.mcp.destructive.request'] = {
        requestId,
        clientName: req.clientName,
        toolName: req.toolName,
        summary: req.summary,
      };
      let settled = false;
      const done = (confirmed: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingDestructives.delete(requestId);
        unsub();
        resolve(confirmed);
      };
      const unsub = bridge.bus.on('com.texther.mcp.destructive.result', (res) => {
        if (res.requestId === requestId) done(res.confirmed);
      });
      const timer = setTimeout(() => done(false), approvalTimeoutMs);
      pendingDestructives.set(requestId, { payload, acked: false });
      openPanel();
      bridge.bus.emit('com.texther.mcp.destructive.request', payload);
    });

  const dispatcher = createCommandDispatcher({
    host: bridge.host,
    helper: bridge.helper,
    settings,
    bus: bridge.bus,
    store: bridge.store,
    fs: bridge.fs,
    paths: bridge.paths,
    platform: bridge.env.platform,
    onSelectTab: (tab) => {
      openPanel();
      bridge.bus.emit('com.texther.panel.selectTab', { tab });
    },
    onOpenSearchBar: () => {
      openSearchBar();
    },
    onOpenAnimator: () => {
      openAnimator();
    },
    onTimerAction: (action) => {
      applyTimerAction(action);
    },
    onConfirmDestructive: (summary) =>
      promptDestructiveViaBus({ clientName: 'texther://', toolName: 'deeplink', summary }),
  });

  const mcpRouter = createMcpRouter({
    host: bridge.host,
    helper: bridge.helper,
    store: bridge.store,
    settings,
    fs: bridge.fs,
    paths: bridge.paths,
    bus: bridge.bus,
    platform: bridge.env.platform,
    hostUiLocale: bridge.env.uiLocale,
    runKnownCommand: (id, args) => dispatcher.runCommand(id, args, 'mcp'),
    promptApproval: promptApprovalViaBus,
    promptDestructive: promptDestructiveViaBus,
  });
  await mcpRouter.init();

  const emitMcpState = (): void => {
    bridge.bus.emit('com.texther.mcp.activity.changed', { entries: mcpRouter.activityLog.list() });
    bridge.bus.emit('com.texther.mcp.clients.changed', { clients: mcpRouter.approval.listApproved() });
  };

  // Listen for panel readiness / state-request / prompt-ack handshake events over the shared CSEvent bus
  const unsubPanelReady = onAnyBus('com.texther.panel.ready', () => {
    emitMcpState();
    emitTimerState();
    flushPendingPrompts();
  });
  const unsubMcpStateReq = onAnyBus('com.texther.mcp.state.request', () => {
    emitMcpState();
  });
  const unsubApprovalAck = onAnyBus('com.texther.mcp.approval.ack', (ev) => {
    const requestId = (ev as { requestId?: string } | null)?.requestId;
    if (requestId) {
      const pending = pendingApprovals.get(requestId);
      if (pending) pending.acked = true;
    }
  });
  const unsubDestructiveAck = onAnyBus('com.texther.mcp.destructive.ack', (ev) => {
    const requestId = (ev as { requestId?: string } | null)?.requestId;
    if (requestId) {
      const pending = pendingDestructives.get(requestId);
      if (pending) pending.acked = true;
    }
  });

  const unsubSearchBarOpen = bridge.bus.on('com.texther.searchbar.open', () => {
    openSearchBar();
  });

  const syncHelperInputConfig = async (s: AppSettings = settings.all()): Promise<void> => {
    try {
      await bridge.helper.setHotkeys(buildHelperHotkeys(s));
    } catch {
      // Helper may not yet be connected; will re-sync on 'hello'
    }
    try {
      const accel = bridge.env.platform === 'mac' ? 'Ctrl+Cmd+V' : 'Ctrl+V';
      await bridge.helper.setSmartPaste(s.hotkeys.smartPasteWin, accel);
    } catch {
      // Helper may not yet be connected; will re-sync on 'hello'
    }
  };

  const registerRegistry = async (): Promise<void> => {
    try {
      await bridge.helper.registerMcpRegistry?.(buildWireMcpRegistry());
    } catch {
      // Helper may not yet be connected; will re-register on 'hello'
    }
  };

  const lifecycle = createHelperLifecycle({ helper: bridge.helper, settings, bus: bridge.bus });
  await lifecycle.start();
  await registerRegistry();
  await syncHelperInputConfig();

  const unsubHotkeysSettings = settings.subscribe('hotkeys', (nextSettings) => {
    void syncHelperInputConfig(nextSettings);
  });

  const unsubHello = bridge.helper.on('hello', () => {
    void registerRegistry();
    void syncHelperInputConfig();
  });

  const unsubMcpReq = bridge.helper.on('mcp.request', (ev) => {
    void mcpRouter
      .handleCall(ev)
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        return mcpToolError('INTERNAL', `Unhandled MCP router failure: ${msg}`);
      })
      .then(async (result) => {
        await bridge.helper.sendMcpResponse?.({ callId: ev.callId, result });
      });
  });

  const unsubMcpCancel = bridge.helper.on('mcp.cancel', (ev) => {
    mcpRouter.cancelCall(ev.callId);
  });

  const unsubUndo = bridge.bus.on('com.texther.mcp.undo', ({ entryId }) => {
    void mcpRouter.activityLog.undo(entryId).then(() => {
      bridge.bus.emit('com.texther.mcp.activity.changed', { entries: mcpRouter.activityLog.list() });
    });
  });

  const unsubRevoke = bridge.bus.on('com.texther.mcp.revoke', ({ clientName }) => {
    void mcpRouter.approval.revoke(clientName).then(() => {
      bridge.bus.emit('com.texther.mcp.clients.changed', { clients: mcpRouter.approval.listApproved() });
    });
  });

  const router = createBackgroundRouter({
    bus: bridge.bus,
    settings,
    onDeepLink: (url) => {
      void dispatcher.handleDeepLink(url);
    },
    onPasteRequest: () => {
      bridge.bus.emit('com.texther.command.run', { commandId: 'texther.pasteImage', source: 'hotkey' });
    },
  });

  const timer = createBackgroundTimerService({
    host: bridge.host,
    bus: bridge.bus,
    ...(opts?.timerPollIntervalMs !== undefined ? { pollIntervalMs: opts.timerPollIntervalMs } : {}),
    onTick: handleTimerTick,
  });
  timer.start();

  // Broadcast initial MCP governance & Timer state to any already-open panel
  emitMcpState();
  emitTimerState();

  return {
    settings,
    mcpRouter,
    dispatcher,
    lifecycle,
    router,
    timer,
    destroy() {
      const flushed = flushTimerTracker(trackerState, Date.now());
      if (flushed.dirty) {
        trackerState = flushed;
        timerDb = { ...timerDb, sessions: trackerState.sessions };
        persistTimerDbQueued(timerDb);
      }
      unsubHello();
      unsubHotkeysSettings();
      unsubSearchBarOpen();
      unsubFocusForTimer();
      unsubTimerToggle();
      unsubTimerDbChanged();
      unsubMcpReq();
      unsubMcpCancel();
      unsubUndo();
      unsubRevoke();
      unsubPanelReady();
      unsubMcpStateReq();
      unsubApprovalAck();
      unsubDestructiveAck();
      pendingApprovals.clear();
      pendingDestructives.clear();
      router.destroy();
      dispatcher.destroy();
      lifecycle.stop();
      timer.stop();
      (bridge.helper as HelperApi & { dispose?: () => void }).dispose?.();
    },
  };
}

if (typeof window !== 'undefined' && isCepEnvironment()) {
  const bridge = createCepBridge({ role: 'background' });
  void bootBackgroundApp(bridge);
}
