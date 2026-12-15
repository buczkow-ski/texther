// spec: ARCHITECTURE §6 (LocalStorageStore for browser demo, prefix "texther:")
import { deepClone } from '../../core/util/deep-equal';
import { type KvFileStore } from './types';

function normRel(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

export class LocalStorageStore implements KvFileStore {
  private readonly prefix: string;
  private readonly watchers = new Map<string, Set<() => void>>();

  constructor(prefix = 'texther:') {
    this.prefix = prefix;
  }

  private storage(): Storage | null {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis as unknown as { localStorage: Storage }).localStorage
      : null;
  }

  async readJson<T>(rel: string, fallback: () => T): Promise<T> {
    const st = this.storage();
    if (!st) return fallback();
    const raw = st.getItem(this.prefix + normRel(rel));
    if (raw === null) return fallback();
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback();
    }
  }

  async writeJson<T>(rel: string, value: T): Promise<void> {
    const st = this.storage();
    const key = normRel(rel);
    if (st) {
      st.setItem(this.prefix + key, JSON.stringify(value, null, 2));
    }
    const set = this.watchers.get(key);
    if (set) {
      for (const fn of [...set]) fn();
    }
  }

  async update<T>(rel: string, fallback: () => T, mutate: (draft: T) => T | void): Promise<T> {
    const cur = await this.readJson(rel, fallback);
    const draft = deepClone(cur);
    const replaced = mutate(draft);
    const next = replaced === undefined ? draft : replaced;
    await this.writeJson(rel, next);
    return next;
  }

  async list(relDir: string, ext?: string): Promise<string[]> {
    const st = this.storage();
    if (!st) return [];
    const dir = normRel(relDir).replace(/\/$/, '');
    const out: string[] = [];
    for (let i = 0; i < st.length; i++) {
      const fullKey = st.key(i);
      if (!fullKey || !fullKey.startsWith(this.prefix)) continue;
      const key = fullKey.slice(this.prefix.length);
      if (dir === '' || key.startsWith(`${dir}/`)) {
        if (!ext || key.endsWith(ext)) out.push(key);
      }
    }
    return out.sort();
  }

  async remove(rel: string): Promise<void> {
    const st = this.storage();
    const key = normRel(rel);
    if (st) st.removeItem(this.prefix + key);
    const set = this.watchers.get(key);
    if (set) {
      for (const fn of [...set]) fn();
    }
  }

  watch(rel: string, fn: () => void): () => void {
    const key = normRel(rel);
    let set = this.watchers.get(key);
    if (!set) {
      set = new Set();
      this.watchers.set(key, set);
    }
    set.add(fn);
    return () => set?.delete(fn);
  }
}
