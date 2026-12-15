// spec: ARCHITECTURE §6 (CepNodeFileStore atomic writes, .bak recovery, mtime concurrency, path traversal guard, watch)
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CepNodeRequire } from '../../src/bridge/cep/cep-env';
import { CepNodeFileStore } from '../../src/bridge/storage/cep-node-store';

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'texther-cepstore-'));
  tmpDirs.push(d);
  return d;
}

const nodeRequireAdapter: CepNodeRequire = (mod: string) => {
  if (mod === 'fs') return fs;
  if (mod === 'path') return path;
  if (mod === 'process') return process;
  throw new Error(`Unsupported module ${mod}`);
};

afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('CepNodeFileStore', () => {
  it('writes atomically, creates .bak, recovers from corrupted main, and filters .bak/.tmp in list()', async () => {
    const dir = makeTempDir();
    const store = new CepNodeFileStore(dir, { requireFn: nodeRequireAdapter });

    await store.writeJson('captionsets/set1.json', { rev: 1 });
    await store.writeJson('captionsets/set1.json', { rev: 2 });

    // Leftover crash temp file must be ignored
    fs.writeFileSync(path.join(dir, 'captionsets', 'set1.json.tmp-123-abc'), '{half', 'utf8');

    expect(await store.readJson('captionsets/set1.json', () => ({ rev: 0 }))).toEqual({ rev: 2 });
    expect(await store.list('captionsets', '.json')).toEqual(['captionsets/set1.json']);

    // Corrupt main file -> recovers from .bak
    fs.writeFileSync(path.join(dir, 'captionsets', 'set1.json'), '{broken', 'utf8');
    expect(await store.readJson('captionsets/set1.json', () => ({ rev: 0 }))).toEqual({ rev: 1 });
  });

  it('re-applies patch on concurrent external modification during update() and blocks path traversal', async () => {
    const dir = makeTempDir();
    const store = new CepNodeFileStore(dir, { requireFn: nodeRequireAdapter });

    await expect(store.readJson('../escape.json', () => null)).rejects.toThrow(/escapes store root/);

    await store.writeJson('state.json', { a: 1, b: 1 });
    let externalDone = false;
    const next = await store.update(
      'state.json',
      () => ({ a: 0, b: 0 }),
      (draft) => {
        if (!externalDone) {
          externalDone = true;
          const full = path.join(dir, 'state.json');
          fs.writeFileSync(full, JSON.stringify({ a: 77, b: 1 }), 'utf8');
          const future = new Date(Date.now() + 2000);
          fs.utimesSync(full, future, future);
        }
        draft.b = 99;
      },
    );
    expect(next).toEqual({ a: 77, b: 99 });
  });

  it('notifies watch() listeners on writes and falls back to polling when fs.watch throws', async () => {
    const dir = makeTempDir();
    const failingWatchFs = {
      promises: fs.promises,
      watch() {
        throw new Error('ENOSPC');
      },
    };
    const req: CepNodeRequire = (mod: string) => {
      if (mod === 'fs') return failingWatchFs;
      if (mod === 'path') return path;
      if (mod === 'process') return process;
      throw new Error(`Unsupported ${mod}`);
    };

    const store = new CepNodeFileStore(dir, { requireFn: req, pollIntervalMs: 30 });
    await store.writeJson('settings.json', { v: 1 });

    let notifications = 0;
    const unsub = store.watch('settings.json', () => {
      notifications++;
    });

    // In-process write triggers watcher immediately
    await store.writeJson('settings.json', { v: 2 });
    expect(notifications).toBe(1);

    // External modification detected via polling fallback
    const full = path.join(dir, 'settings.json');
    fs.writeFileSync(full, JSON.stringify({ v: 3 }), 'utf8');
    const future = new Date(Date.now() + 4000);
    fs.utimesSync(full, future, future);

    await new Promise((r) => setTimeout(r, 90));
    expect(notifications).toBeGreaterThanOrEqual(2);

    unsub();
  });
});
