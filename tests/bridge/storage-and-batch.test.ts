// spec: ARCHITECTURE §3.1, §6, PLAN Phase 2
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runBatched } from '../../src/bridge/batch';
import { NodeFileStore } from '../../src/bridge/storage/node-file-store';

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'texther-store-'));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('ARCHITECTURE §6 NodeFileStore atomic writes & concurrency', () => {
  it('writes atomically, creates .bak, and ignores leftover .tmp files from simulated crash', async () => {
    const dir = makeTempDir();
    const store = new NodeFileStore(dir);

    await store.writeJson('settings.json', { version: 1, count: 1 });
    await store.writeJson('settings.json', { version: 1, count: 2 });

    // Simulate crash leaving behind a half-written temp file
    fs.writeFileSync(path.join(dir, 'settings.json.tmp-999-crash'), '{broken', 'utf8');

    const loaded = await store.readJson('settings.json', () => ({ version: 1, count: 0 }));
    expect(loaded.count).toBe(2);

    // Backup holds previous version and recovers if main is corrupted
    fs.writeFileSync(path.join(dir, 'settings.json'), '{corrupted!', 'utf8');
    const recovered = await store.readJson('settings.json', () => ({ version: 1, count: 0 }));
    expect(recovered.count).toBe(1);
  });

  it('re-applies patch on concurrent external modification during update()', async () => {
    const dir = makeTempDir();
    const store = new NodeFileStore(dir);
    await store.writeJson('state.json', { a: 1, b: 1 });

    let externalWriteDone = false;
    const result = await store.update(
      'state.json',
      () => ({ a: 0, b: 0 }),
      (draft) => {
        if (!externalWriteDone) {
          externalWriteDone = true;
          // External writer modifies file concurrently before store writes back
          const target = path.join(dir, 'state.json');
          fs.writeFileSync(target, JSON.stringify({ a: 99, b: 1 }), 'utf8');
          const future = new Date(Date.now() + 2000);
          fs.utimesSync(target, future, future);
        }
        draft.b = 42;
      },
    );

    expect(result).toEqual({ a: 99, b: 42 });
  });
});

describe('ARCHITECTURE §3.1 runBatched chunking & cancellation', () => {
  it('honours AbortSignal between chunks and reports partial applied counts', async () => {
    const controller = new AbortController();
    const ops = Array.from({ length: 10 }, (_, i) => i);
    const seenChunks: number[][] = [];
    const progressCalls: [number, number][] = [];

    const res = await runBatched(
      ops,
      3,
      async (slice) => {
        seenChunks.push(slice);
        if (seenChunks.length === 2) {
          controller.abort();
        }
      },
      {
        signal: controller.signal,
        onProgress: (done, total) => progressCalls.push([done, total]),
      },
    );

    expect(res).toEqual({ applied: 6, total: 10, cancelled: true });
    expect(seenChunks).toEqual([
      [0, 1, 2],
      [3, 4, 5],
    ]);
    expect(progressCalls).toEqual([
      [3, 10],
      [6, 10],
    ]);
  });
});
