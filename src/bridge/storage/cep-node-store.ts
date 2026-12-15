// spec: ARCHITECTURE §6 (CEP disk-backed KvFileStore via cep_node fs: atomic write/.bak, AV retry, mtime concurrency, cross-renderer watch)
import { deepClone } from '../../core/util/deep-equal';
import { type CepNodeRequire, getCepNodeRequire } from '../cep/cep-env';
import { type KvFileStore } from './types';

interface NodeFileHandleLike {
  writeFile(data: string, encoding: string): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

interface NodeDirentLike {
  name: string;
  isDirectory(): boolean;
}

interface NodeFsWatcherLike {
  close(): void;
  unref?(): void;
}

interface NodeFsModuleLike {
  promises: {
    readFile(p: string, enc: string): Promise<string>;
    writeFile(p: string, data: string, enc?: string): Promise<void>;
    open?(p: string, flags: string): Promise<NodeFileHandleLike>;
    copyFile(src: string, dest: string): Promise<void>;
    rename(from: string, to: string): Promise<void>;
    mkdir(p: string, opts?: { recursive?: boolean }): Promise<void>;
    stat(p: string): Promise<{ mtimeMs: number }>;
    unlink(p: string): Promise<void>;
    readdir(p: string, opts: { withFileTypes: true }): Promise<NodeDirentLike[]>;
  };
  watch?(
    filename: string,
    options: { persistent?: boolean },
    listener: (eventType: string, filename?: string | null) => void,
  ): NodeFsWatcherLike;
}

interface NodePathModuleLike {
  sep: string;
  resolve(...segments: string[]): string;
  dirname(p: string): string;
  basename(p: string): string;
  join(...segments: string[]): string;
  relative(from: string, to: string): string;
}

interface NodeProcessLike {
  pid?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function renameWithRetry(
  fsMod: NodeFsModuleLike,
  from: string,
  to: string,
  maxRetries = 5,
  delayMs = 50,
): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      await fsMod.promises.rename(from, to);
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

export interface CepNodeFileStoreOptions {
  requireFn?: CepNodeRequire;
  pollIntervalMs?: number;
}

export class CepNodeFileStore implements KvFileStore {
  private readonly fsMod: NodeFsModuleLike;
  private readonly pathMod: NodePathModuleLike;
  private readonly pid: number;
  private readonly rootDir: string;
  private readonly pollIntervalMs: number;
  private readonly mtimes = new Map<string, number>();
  private readonly watchers = new Map<string, Set<() => void>>();
  private readonly osWatchCleanups = new Map<string, () => void>();
  private readonly selfWriting = new Set<string>();

  constructor(rootDir: string, opts?: CepNodeFileStoreOptions) {
    const req = opts?.requireFn ?? getCepNodeRequire();
    if (!req) {
      throw new Error('cep_node require is unavailable for CepNodeFileStore');
    }
    const fsMod = req('fs') as NodeFsModuleLike | undefined;
    const pathMod = req('path') as NodePathModuleLike | undefined;
    const proc = req('process') as NodeProcessLike | undefined;
    if (!fsMod?.promises || !pathMod) {
      throw new Error('cep_node fs/path modules are unavailable for CepNodeFileStore');
    }
    this.fsMod = fsMod;
    this.pathMod = pathMod;
    this.pid = typeof proc?.pid === 'number' ? proc.pid : 0;
    this.rootDir = pathMod.resolve(rootDir);
    this.pollIntervalMs = opts?.pollIntervalMs ?? 1500;
  }

  private normalizeRel(rel: string): string {
    return rel.replace(/\\/g, '/').replace(/^\/+/, '');
  }

  private resolveSafe(rel: string): string {
    const clean = this.normalizeRel(rel);
    const full = this.pathMod.resolve(this.rootDir, clean);
    const sep = this.pathMod.sep;
    const rootPrefix = this.rootDir.endsWith(sep) ? this.rootDir : this.rootDir + sep;
    if (full !== this.rootDir && !full.startsWith(rootPrefix)) {
      throw new Error(`Path escapes store root: "${rel}"`);
    }
    return full;
  }

  private async statMtime(fullPath: string): Promise<number> {
    try {
      const st = await this.fsMod.promises.stat(fullPath);
      return st.mtimeMs;
    } catch {
      return 0;
    }
  }

  private emitWatchers(norm: string): void {
    const set = this.watchers.get(norm);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn();
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private ensureOsWatch(norm: string): void {
    if (this.osWatchCleanups.has(norm)) return;
    const full = this.resolveSafe(norm);
    const dir = this.pathMod.dirname(full);
    const base = this.pathMod.basename(full);

    let lastSeenMtime = this.mtimes.get(full) ?? 0;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let fsWatcher: NodeFsWatcherLike | null = null;
    let closed = false;

    const checkExternalChange = (): void => {
      if (closed || this.selfWriting.has(full)) return;
      void this.statMtime(full).then((mtime) => {
        if (closed || this.selfWriting.has(full)) return;
        const known = this.mtimes.get(full) ?? lastSeenMtime;
        if (mtime > 0 && mtime !== known && mtime !== lastSeenMtime) {
          lastSeenMtime = mtime;
          this.mtimes.set(full, mtime);
          this.emitWatchers(norm);
        }
      });
    };

    const scheduleCheck = (): void => {
      if (closed) return;
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        checkExternalChange();
      }, 40);
    };

    let attachedNative = false;
    if (typeof this.fsMod.watch === 'function') {
      try {
        fsWatcher = this.fsMod.watch(dir, { persistent: false }, (_ev, changedName) => {
          if (!changedName || changedName === base || changedName.toLowerCase() === base.toLowerCase()) {
            scheduleCheck();
          }
        });
        fsWatcher.unref?.();
        attachedNative = true;
      } catch {
        fsWatcher = null;
        attachedNative = false;
      }
    }

    if (!attachedNative && this.pollIntervalMs > 0) {
      pollTimer = setInterval(checkExternalChange, this.pollIntervalMs);
      (pollTimer as unknown as { unref?: () => void }).unref?.();
    }

    this.osWatchCleanups.set(norm, () => {
      closed = true;
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      if (pollTimer !== null) clearInterval(pollTimer);
      try {
        fsWatcher?.close();
      } catch {
        // ignore
      }
    });
  }

  private teardownOsWatch(norm: string): void {
    const cleanup = this.osWatchCleanups.get(norm);
    if (cleanup) {
      this.osWatchCleanups.delete(norm);
      cleanup();
    }
  }

  async readJson<T>(rel: string, fallback: () => T): Promise<T> {
    const full = this.resolveSafe(rel);
    try {
      const [raw, st] = await Promise.all([
        this.fsMod.promises.readFile(full, 'utf8'),
        this.fsMod.promises.stat(full),
      ]);
      this.mtimes.set(full, st.mtimeMs);
      return JSON.parse(raw) as T;
    } catch {
      try {
        const bak = await this.fsMod.promises.readFile(`${full}.bak`, 'utf8');
        return JSON.parse(bak) as T;
      } catch {
        return fallback();
      }
    }
  }

  async writeJson<T>(rel: string, value: T): Promise<void> {
    const full = this.resolveSafe(rel);
    const dir = this.pathMod.dirname(full);
    await this.fsMod.promises.mkdir(dir, { recursive: true });

    const payload = JSON.stringify(value, null, 2) + '\n';
    const tmp = `${full}.tmp-${this.pid}-${Math.random().toString(36).slice(2, 10)}`;

    this.selfWriting.add(full);
    try {
      if (typeof this.fsMod.promises.open === 'function') {
        const fh = await this.fsMod.promises.open(tmp, 'w');
        try {
          await fh.writeFile(payload, 'utf8');
          await fh.sync();
        } finally {
          await fh.close();
        }
      } else {
        await this.fsMod.promises.writeFile(tmp, payload, 'utf8');
      }

      // Preserve previous version as .bak
      try {
        await this.fsMod.promises.copyFile(full, `${full}.bak`);
      } catch {
        // original may not exist yet
      }

      try {
        await renameWithRetry(this.fsMod, tmp, full, 5, 50);
      } catch (err) {
        await this.fsMod.promises.unlink(tmp).catch(() => {});
        throw err;
      }

      this.mtimes.set(full, await this.statMtime(full));
    } finally {
      this.selfWriting.delete(full);
    }

    const norm = this.normalizeRel(rel);
    this.emitWatchers(norm);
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
      let entries: NodeDirentLike[];
      try {
        entries = await this.fsMod.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const p = this.pathMod.join(dir, e.name);
        if (e.isDirectory()) {
          await walk(p);
        } else if (!e.name.endsWith('.bak') && !e.name.includes('.tmp-')) {
          if (!ext || e.name.endsWith(ext)) {
            results.push(this.pathMod.relative(this.rootDir, p).replace(/\\/g, '/'));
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
      await this.fsMod.promises.unlink(full);
    } catch {
      // ignore if missing
    }
    try {
      await this.fsMod.promises.unlink(`${full}.bak`);
    } catch {
      // ignore
    }
    this.mtimes.delete(full);
  }

  watch(rel: string, fn: () => void): () => void {
    const norm = this.normalizeRel(rel);
    let set = this.watchers.get(norm);
    if (!set) {
      set = new Set();
      this.watchers.set(norm, set);
    }
    set.add(fn);
    this.ensureOsWatch(norm);
    return () => {
      set?.delete(fn);
      if (set && set.size === 0) {
        this.watchers.delete(norm);
        this.teardownOsWatch(norm);
      }
    };
  }
}
