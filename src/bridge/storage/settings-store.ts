// spec: ARCHITECTURE §7.1 (SettingsStore with get/set/subscribe and bus broadcast)
import { createDefaultSettings } from '../../core/settings/defaults';
import { type AppSettings } from '../../core/settings/schema';
import { getSettingByPath, setSettingByPath, validateSettings } from '../../core/settings/validate';
import { type EventBus } from '../bus-events';
import { type KvFileStore } from './types';

export interface SettingsStore {
  load(): Promise<AppSettings>;
  all(): AppSettings;
  get<T = unknown>(path: string): T;
  set(path: string, value: unknown): Promise<AppSettings>;
  replace(next: AppSettings): Promise<AppSettings>;
  subscribe(pathPrefix: string, fn: (settings: AppSettings) => void): () => void;
}

export function createSettingsStore(store: KvFileStore, bus?: EventBus): SettingsStore {
  let cached: AppSettings = createDefaultSettings();
  const subscribers = new Map<string, Set<(s: AppSettings) => void>>();

  const notify = (changedKeys: string[]): void => {
    for (const [prefix, fns] of subscribers.entries()) {
      if (prefix === '*' || changedKeys.some((k) => k === prefix || k.startsWith(`${prefix}.`) || prefix.startsWith(`${k}.`))) {
        for (const fn of [...fns]) fn(cached);
      }
    }
  };

  const load = async (): Promise<AppSettings> => {
    const raw = await store.readJson<unknown>('settings.json', createDefaultSettings);
    const validated = validateSettings(raw);
    cached = validated.ok ? validated.value : createDefaultSettings();
    return cached;
  };

  if (bus) {
    bus.on('com.texther.settings.changed', ({ keys }) => {
      void load().then(() => notify(keys));
    });
  }

  return {
    load,
    all: () => cached,
    get<T = unknown>(path: string): T {
      return getSettingByPath(cached, path) as T;
    },
    async set(path: string, value: unknown): Promise<AppSettings> {
      const updated = await store.update<AppSettings>('settings.json', createDefaultSettings, (draft) => {
        const valid = validateSettings(draft);
        const base = valid.ok ? valid.value : createDefaultSettings();
        return setSettingByPath(base, path, value);
      });
      cached = updated;
      notify([path]);
      bus?.emit('com.texther.settings.changed', { keys: [path] });
      return cached;
    },
    async replace(next: AppSettings): Promise<AppSettings> {
      const validated = validateSettings(next);
      cached = validated.ok ? validated.value : createDefaultSettings();
      await store.writeJson('settings.json', cached);
      notify(['*']);
      bus?.emit('com.texther.settings.changed', { keys: ['*'] });
      return cached;
    },
    subscribe(pathPrefix: string, fn: (settings: AppSettings) => void): () => void {
      let set = subscribers.get(pathPrefix);
      if (!set) {
        set = new Set();
        subscribers.set(pathPrefix, set);
      }
      set.add(fn);
      return () => set?.delete(fn);
    },
  };
}
