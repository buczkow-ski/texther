// spec: ARCHITECTURE §6 (in-memory store for unit/flow tests)
import { deepClone } from '../../core/util/deep-equal';
import { type KvFileStore } from './types';

function normRel(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

export class MemoryStore implements KvFileStore {
  private readonly files = new Map<string, string>();
  private readonly watchers = new Map<string, Set<() => void>>();

  async readJson<T>(rel: string, fallback: () => T): Promise<T> {
    const raw = this.files.get(normRel(rel));
    if (raw === undefined) return fallback();
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback();
    }
  }

  async writeJson<T>(rel: string, value: T): Promise<void> {
    const key = normRel(rel);
    this.files.set(key, JSON.stringify(value, null, 2));
    this.notify(key);
  }

  async update<T>(rel: string, fallback: () => T, mutate: (draft: T) => T | void): Promise<T> {
    const current = await this.readJson(rel, fallback);
    const draft = deepClone(current);
    const maybeReplaced = mutate(draft);
    const next = maybeReplaced === undefined ? draft : maybeReplaced;
    await this.writeJson(rel, next);
    return next;
  }

  async list(relDir: string, ext?: string): Promise<string[]> {
    const prefix = normRel(relDir).replace(/\/$/, '');
    const out: string[] = [];
    for (const key of this.files.keys()) {
      if (prefix === '' || key.startsWith(`${prefix}/`)) {
        if (!ext || key.endsWith(ext)) {
          out.push(key);
        }
      }
    }
    return out.sort();
  }

  async remove(rel: string): Promise<void> {
    const key = normRel(rel);
    this.files.delete(key);
    this.notify(key);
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

  private notify(key: string): void {
    const set = this.watchers.get(key);
    if (!set) return;
    for (const fn of [...set]) fn();
  }
}
