// spec: ARCHITECTURE §4.1 (HelperLauncher stderr draining, exit code 3 fast path, fail-fast on crash, kill on timeout, --parent-pid role safety)
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CepNodeRequire } from '../../src/bridge/cep/cep-env';
import { spawnTextherHelper } from '../../src/bridge/cep/helper-launcher';
import { type SessionInfo } from '../../src/bridge/cep/helper-client';

const SAMPLE_SESSION: SessionInfo = {
  port: 49200,
  token: 'session-tok',
  pid: 4242,
  protocol: 1,
  startedAt: '2026-01-01T00:00:00Z',
};

interface FakeChild extends EventEmitter {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: ReturnType<typeof vi.fn>;
  unref: ReturnType<typeof vi.fn>;
}

function makeFakeEnv(opts: {
  sessionJson?: string | null;
  onSpawn: (cmd: string, args: string[], spawnOpts: unknown, child: FakeChild) => void;
}): { req: CepNodeRequire; spawnSpy: ReturnType<typeof vi.fn> } {
  const spawnSpy = vi.fn((cmd: string, args: string[], spawnOpts: unknown) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
      unref: vi.fn(),
    });
    opts.onSpawn(cmd, args, spawnOpts, child);
    return child;
  });

  const req: CepNodeRequire = (mod: string) => {
    if (mod === 'child_process') return { spawn: spawnSpy };
    if (mod === 'process') return { pid: 9999 };
    if (mod === 'path') return { join: (...parts: string[]) => parts.join('/') };
    if (mod === 'fs') {
      return {
        promises: {
          readFile: async () => {
            if (!opts.sessionJson) throw new Error('ENOENT');
            return opts.sessionJson;
          },
        },
      };
    }
    throw new Error(`Unexpected module ${mod}`);
  };

  return { req, spawnSpy };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('HelperLauncher hardening', () => {
  it('resolves immediately on exit code 3 (already running) by reading session.json', async () => {
    const { req } = makeFakeEnv({
      sessionJson: JSON.stringify(SAMPLE_SESSION),
      onSpawn: (_cmd, _args, _opts, child) => {
        queueMicrotask(() => child.emit('exit', 3, null));
      },
    });

    const sess = await spawnTextherHelper({
      helperPath: 'C:\\ext\\TextherHelper.exe',
      dataDir: 'C:\\data',
      requireFn: req,
      timeoutMs: 5000,
    });

    expect(sess).toEqual(SAMPLE_SESSION);
  });

  it('drains stderr continuously and fails fast on non-zero exit with stderr diagnostics', async () => {
    const { req } = makeFakeEnv({
      sessionJson: null,
      onSpawn: (_cmd, _args, _opts, child) => {
        queueMicrotask(() => {
          // Emit >8 KiB to verify stderr listener is attached and drains without throwing/blocking
          expect(child.stderr.listenerCount('data')).toBeGreaterThan(0);
          child.stderr.emit('data', Buffer.alloc(6000, 'x'));
          child.stderr.emit('data', Buffer.from('\nfatal: Vulkan init error\n', 'utf8'));
          child.emit('exit', 1, null);
        });
      },
    });

    await expect(
      spawnTextherHelper({
        helperPath: 'C:\\ext\\TextherHelper.exe',
        dataDir: 'C:\\data',
        requireFn: req,
        timeoutMs: 5000,
      }),
    ).rejects.toThrow(/code 1[\s\S]*Vulkan init error/);
  });

  it('kills child process on startup timeout', async () => {
    vi.useFakeTimers();
    let spawnedChild!: FakeChild;
    const { req } = makeFakeEnv({
      sessionJson: null,
      onSpawn: (_cmd, _args, _opts, child) => {
        spawnedChild = child;
      },
    });

    const p = spawnTextherHelper({
      helperPath: 'C:\\ext\\TextherHelper.exe',
      dataDir: 'C:\\data',
      requireFn: req,
      timeoutMs: 200,
    });
    const assertion = expect(p).rejects.toThrow(/Timed out waiting for TextherHelper/);

    await vi.advanceTimersByTimeAsync(250);
    await assertion;
    expect(spawnedChild.kill).toHaveBeenCalledTimes(1);
  });

  it('omits --parent-pid when spawned from disposable panel renderer, includes it for background, and respects omitDataDirArg', async () => {
    const recordedArgs: string[][] = [];
    const { req } = makeFakeEnv({
      sessionJson: JSON.stringify(SAMPLE_SESSION),
      onSpawn: (_cmd, args, _opts, child) => {
        recordedArgs.push([...args]);
        queueMicrotask(() => child.stdout.emit('data', Buffer.from('TEXTHER_READY {"port":49200}\n', 'utf8')));
      },
    });

    await spawnTextherHelper({
      helperPath: 'C:\\ext\\TextherHelper.exe',
      dataDir: 'C:\\Users\\Test\\AppData\\Roaming\\Texther',
      role: 'panel',
      omitDataDirArg: true,
      requireFn: req,
    });

    expect(recordedArgs[0]).not.toContain('--parent-pid');
    expect(recordedArgs[0]).not.toContain('--data-dir');

    await spawnTextherHelper({
      helperPath: 'C:\\ext\\TextherHelper.exe',
      dataDir: 'C:\\custom\\data',
      role: 'background',
      requireFn: req,
    });

    expect(recordedArgs[1]).toContain('--parent-pid');
    expect(recordedArgs[1]).toContain('9999');
    expect(recordedArgs[1]).toContain('--data-dir');
    expect(recordedArgs[1]).toContain('C:\\custom\\data');
  });
});
