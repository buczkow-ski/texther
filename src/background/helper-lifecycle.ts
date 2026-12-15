// spec: ARCHITECTURE §2, §4 (Background extension owns TextherHelper lifecycle & reconnection)
import { type EventBus } from '../bridge/bus-events';
import { type HelperApi, type HelperStatus } from '../bridge/helper-api';
import { type SettingsStore } from '../bridge/storage/settings-store';

export interface HelperLifecycleHandle {
  start(): Promise<void>;
  stop(): void;
  getStatus(): HelperStatus;
}

export function createHelperLifecycle(opts: {
  helper: HelperApi;
  settings: SettingsStore;
  bus: EventBus;
}): HelperLifecycleHandle {
  let active = true;
  let unsubs: (() => void)[] = [];

  const emitStatus = (): void => {
    opts.bus.emit('com.texther.helper.status', opts.helper.status());
  };

  const start = async (): Promise<void> => {
    if (!active) return;
    if (opts.settings.all().helper.autoStart) {
      try {
        await opts.helper.start();
      } catch {
        // Helper may not be installed in dev/mock environments
      }
    }
    emitStatus();

    const forwardTypes = [
      'hello',
      'job.progress',
      'job.partial',
      'job.done',
      'job.failed',
      'job.cancelled',
      'hotkey',
      'deeplink',
      'focus.changed',
      'paste.request',
      'log',
      'mcp.request',
      'mcp.cancel',
    ] as const;

    for (const type of forwardTypes) {
      unsubs.push(
        opts.helper.on(type, (ev) => {
          opts.bus.emit('com.texther.helper.event', ev);
          if (type === 'hello') emitStatus();
        }),
      );
    }
  };

  return {
    start,
    stop() {
      active = false;
      for (const u of unsubs) u();
      unsubs = [];
    },
    getStatus: () => opts.helper.status(),
  };
}
