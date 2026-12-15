// spec: ARCHITECTURE §6 (atomic JSON writes with .bak, AV rename retry, mtime concurrency check)
import * as fs from 'node:fs';
import * as path from 'node:path';
import { deepClone } from '../../core/util/deep-equal';
import { type KvFileStore } from './types';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function renameWithRetry(from: string, to: string, maxRetries = 5, delayMs = 50): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await sleep(delayMs);
      }
    }
  }
  throw lastErr;
}

export class NodeFileStore implements KvFileStore {
  private readonly rootDir: string;
  private readonly mtimes = new Map<string, number>();
  private readonly watchers = new Map<string, Set<() => void>>();

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  private resolveSafe(rel: string): string {
    const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    const full = path.resolve(this.rootDir, clean);
    const rootPrefix = this.rootDir.endsWith(path.sep) ? this.rootDir : this.rootDir + path.sep;
    if (full !== this.rootDir && !full.startsWith(rootPrefix)) {
      throw new Error(`Path escapes store root: "${rel}"`);
    }
    return full;
  }

  private async statMtime(fullPath: string): Promise<number> {
    try {
      const st = await fs.promises.stat(fullPath);
      return st.mtimeMs;
    } catch {
      return 0;
    }
  }

  async readJson<T>(rel: string, fallback: () => T): Promise<T> {
    const full = this.resolveSafe(rel);
    try {
      const [raw, st] = await Promise.all([fs.promises.readFile(full, 'utf8'), fs.promises.stat(full)]);
      this.mtimes.set(full, st.mtimeMs);
      return JSON.parse(raw) as T;
    } catch {
      // Try backup if main file is corrupt or missing
      try {
        const bak = await fs.promises.readFile(`${full}.bak`, 'utf8');
        return JSON.parse(bak) as T;
      } catch {
        return fallback();
      }
    }
  }

  async writeJson<T>(rel: string, value: T): Promise<void> {
    const full = this.resolveSafe(rel);
    const dir = path.dirname(full);
    await fs.promises.mkdir(dir, { recursive: true });

    const payload = JSON.stringify(value, null, 2) + '\n';
    const tmp = `${full}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;

    const fh = await fs.promises.open(tmp, 'w');
    try {
      await fh.writeFile(payload, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }

    // Preserve previous version as .bak
    try {
      await fs.promises.copyFile(full, `${full}.bak`);
    } catch {
      // original may not exist yet
    }

    await renameWithRetry(tmp, full, 5, 50);
    this.mtimes.set(full, await this.statMtime(full));

    const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    const set = this.watchers.get(norm);
    if (set) {
      for (const fn of [...set]) fn();
    }
  }

  async update<T>(rel: string, fallback: () => T, mutate: (draft: T) => T | void): Promise<T> {
    const full = this.resolveSafe(rel);
    for (let attempt = 0; attempt < 5; attempt++) {
      const beforeMtime = await this.statMtime(full);
      const current = await this.readJson(rel, fallback);
      const draft = deepClone(current);
      const replaced = mutate(draft);
      const next = replaced === undefined ? draft : replaced;
      const checkMtime = await this.statMtime(full);
      if (checkMtime !== beforeMtime && attempt < 4) {
        // Concurrent external modification detected — re-read and re-apply
        continue;
      }
      await this.writeJson(rel, next);
      return next;
    }
    const finalCurrent = await this.readJson(rel, fallback);
    const draft = deepClone(finalCurrent);
    const replaced = mutate(draft);
    const next = replaced === undefined ? draft : replaced;
    await this.writeJson(rel, next);
    return next;
  }

  async list(relDir: string, ext?: string): Promise<string[]> {
    const fullDir = this.resolveSafe(relDir);
    const results: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          await walk(p);
        } else if (!e.name.endsWith('.bak') && !e.name.includes('.tmp-')) {
          if (!ext || e.name.endsWith(ext)) {
            results.push(path.relative(this.rootDir, p).replace(/\\/g, '/'));
          }
        }
      }
    };
    await walk(fullDir);
    return results.sort();
  }

  async remove(rel: string): Promise<void> {
    const full = this.resolveSafe(rel);
    try {
      await fs.promises.unlink(full);
    } catch {
      // ignore if missing
    }
    try {
      await fs.promises.unlink(`${full}.bak`);
    } catch {
      // ignore
    }
    this.mtimes.delete(full);
  }

  watch(rel: string, fn: () => void): () => void {
    const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    let set = this.watchers.get(norm);
    if (!set) {
      set = new Set();
      this.watchers.set(norm, set);
    }
    set.add(fn);
    return () => set?.delete(fn);
  }
}
