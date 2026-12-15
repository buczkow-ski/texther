// spec: FEATURES §10 (Background automatic Timer service: polls active project & idle timeout)
import { type EventBus } from '../bridge/bus-events';
import { type HostClient } from '../bridge/host-api';

export interface TimerServiceHandle {
  start(): void;
  stop(): void;
  getActiveProjectId(): string | null;
  isTracking(): boolean;
}

export function createBackgroundTimerService(opts: {
  host: HostClient;
  bus: EventBus;
  pollIntervalMs?: number;
  idleThresholdMs?: number;
  onTick?: (projectId: string, elapsedMs: number) => void;
}): TimerServiceHandle {
  const pollMs = opts.pollIntervalMs ?? 5000;
  const idleMs = opts.idleThresholdMs ?? 5 * 60_000;
  let timerId: number | null = null;
  let activeProjectId: string | null = null;
  let lastActivityMs = Date.now();
  let lastTickMs = Date.now();
  let premiereForeground = true;

  const unsub = opts.bus.on('com.texther.helper.event', (ev) => {
    if (ev.type === 'focus.changed') {
      premiereForeground = ev.focus.app === 'premiere';
      const idleMsNow = ev.focus.idleSec * 1000;
      if (idleMsNow < idleMs) {
        lastActivityMs = Date.now() - idleMsNow;
      }
    }
  });

  const tick = async (): Promise<void> => {
    const now = Date.now();
    const dt = now - lastTickMs;
    lastTickMs = now;
    try {
      const info = await opts.host.call('project.info');
      activeProjectId = info?.path ?? info?.name ?? null;
    } catch {
      activeProjectId = null;
    }
    if (activeProjectId && premiereForeground && now - lastActivityMs < idleMs) {
      opts.onTick?.(activeProjectId, dt);
    }
  };

  return {
    start() {
      if (timerId !== null) return;
      lastTickMs = Date.now();
      timerId = window.setInterval(() => void tick(), pollMs);
    },
    stop() {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
      unsub();
    },
    getActiveProjectId: () => activeProjectId,
    isTracking: () => timerId !== null && activeProjectId !== null && premiereForeground,
  };
}
