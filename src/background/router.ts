// spec: ARCHITECTURE §2, FEATURES §6 (Background router: hotkeys, deep links, smart paste)
import { type EventBus } from '../bridge/bus-events';
import { type SettingsStore } from '../bridge/storage/settings-store';

export interface BackgroundRouterHandle {
  destroy(): void;
}

export function createBackgroundRouter(opts: {
  bus: EventBus;
  settings: SettingsStore;
  onDeepLink?: (url: string) => void;
  onPasteRequest?: (accelerator: string) => void;
}): BackgroundRouterHandle {
  const unsub = opts.bus.on('com.texther.helper.event', (ev) => {
    const s = opts.settings.all();
    if (ev.type === 'hotkey') {
      if (ev.id === 'searchbar') {
        opts.bus.emit('com.texther.searchbar.open', {});
        return;
      }
      const binding = s.hotkeys.bindings.find((b) => b.id === ev.id);
      if (binding?.commandId) {
        opts.bus.emit('com.texther.command.run', { commandId: binding.commandId, source: 'hotkey' });
      }
    } else if (ev.type === 'deeplink') {
      if (!s.deeplinks.enabled) return;
      opts.onDeepLink?.(ev.url);
    } else if (ev.type === 'paste.request') {
      opts.onPasteRequest?.(ev.accelerator);
    }
  });

  return {
    destroy() {
      unsub();
    },
  };
}
