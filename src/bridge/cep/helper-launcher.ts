// spec: ARCHITECTURE §4.1 (spawn TextherHelper serve and wait <= 10s for TEXTHER_READY; drain stderr, handle exit code 3, kill on timeout)
import { HelperError } from '../errors';
import { type CepNodeRequire, getCepNodeRequire } from './cep-env';
import { type SessionInfo } from './helper-client';

const MAX_STDERR_TAIL = 4096;
const DEFAULT_START_TIMEOUT_MS = 10_000;

export function resolveHelperBinaryPath(extensionRoot: string, platform: 'win' | 'mac', customPath?: string): string {
  if (customPath && customPath.trim().length > 0) return customPath.trim();
  if (platform === 'win') {
    return `${extensionRoot.replace(/[\\/]+$/, '')}\\bin\\win-x64\\TextherHelper.exe`;
  }
  return `${extensionRoot.replace(/\/+$/, '')}/bin/macos/TextherHelper.app/Contents/MacOS/TextherHelper`;
}

export async function readSessionFile(
  dataDir: string,
  requireFn?: CepNodeRequire,
): Promise<SessionInfo | null> {
  const req = requireFn ?? getCepNodeRequire();
  if (!req) return null;
  const fs = req('fs') as { promises: { readFile(p: string, enc: string): Promise<string> } };
  const path = req('path') as { join(...a: string[]): string };
  try {
    const raw = await fs.promises.readFile(path.join(dataDir, 'run', 'session.json'), 'utf8');
    const parsed = JSON.parse(raw) as SessionInfo;
    if (typeof parsed.port === 'number' && typeof parsed.token === 'string') return parsed;
    return null;
  } catch {
    return null;
  }
}

export interface SpawnHelperOptions {
  helperPath: string;
  dataDir: string;
  resident?: boolean;
  logLevel?: string;
  /** Extension role: only persistent 'background' (or explicit parentPid) binds --parent-pid; disposable panel renderers never tie helper lifetime to their own PID. */
  role?: 'panel' | 'background';
  /** Explicit host parent PID (e.g., Premiere Pro PID) to pass via --parent-pid. */
  parentPid?: number;
  /** Omit --data-dir CLI arg when dataDir is the default OS Roaming path so helper preserves Roaming/Local split. */
  omitDataDirArg?: boolean;
  /** Startup timeout in ms (default 10000). */
  timeoutMs?: number;
  /** Optional dependency injection for unit testing. */
  requireFn?: CepNodeRequire;
}

interface SpawnedStreamLike {
  on(ev: string, fn: (chunk: unknown) => void): void;
  resume?(): void;
}

interface SpawnedChildLike {
  stdout: SpawnedStreamLike | null;
  stderr?: SpawnedStreamLike | null;
  on(ev: string, fn: (...args: unknown[]) => void): void;
  kill(signal?: string): void;
  unref?(): void;
}

interface ChildProcessModuleLike {
  spawn(
    cmd: string,
    args: string[],
    options: {
      detached: boolean;
      windowsHide: boolean;
      stdio: ['ignore', 'pipe', 'pipe' | 'ignore'];
    },
  ): SpawnedChildLike;
}

export async function spawnTextherHelper(opts: SpawnHelperOptions): Promise<SessionInfo> {
  const req = opts.requireFn ?? getCepNodeRequire();
  if (!req) {
    throw new HelperError('UNREACHABLE', 'cep_node child_process unavailable');
  }
  const cp = req('child_process') as ChildProcessModuleLike;
  const proc = req('process') as { pid?: number } | undefined;

  const args = ['serve'];
  // Never tie helper lifetime to a disposable panel CEPHtmlEngine renderer PID.
  if (typeof opts.parentPid === 'number' && opts.parentPid > 0) {
    args.push('--parent-pid', String(opts.parentPid));
  } else if (opts.role === 'background' && typeof proc?.pid === 'number' && proc.pid > 0) {
    args.push('--parent-pid', String(proc.pid));
  }
  if (!opts.omitDataDirArg) {
    args.push('--data-dir', opts.dataDir);
  }
  args.push('--log-level', opts.logLevel ?? 'info');
  if (opts.resident) args.push('--resident');

  const timeoutMs = opts.timeoutMs ?? DEFAULT_START_TIMEOUT_MS;
  const detached = opts.role !== 'background' && !(typeof opts.parentPid === 'number' && opts.parentPid > 0);

  return new Promise<SessionInfo>((resolve, reject) => {
    const child = cp.spawn(opts.helperPath, args, {
      detached,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrTail = '';
    let done = false;

    const finishError = (err: HelperError): void => {
      if (done) return;
      done = true;
      stdoutBuf = '';
      stderrTail = '';
      clearTimeout(timer);
      reject(err);
    };

    const finishFromSession = (missingMsg: string, shouldUnref: boolean): void => {
      if (done) return;
      done = true;
      stdoutBuf = '';
      stderrTail = '';
      clearTimeout(timer);
      if (shouldUnref) child.unref?.();
      void readSessionFile(opts.dataDir, req).then((sess) => {
        if (sess) resolve(sess);
        else reject(new HelperError('INTERNAL', missingMsg));
      });
    };

    const timer = setTimeout(() => {
      if (done) return;
      try {
        child.kill();
      } catch {
        // ignore kill error
      }
      const tail = stderrTail.trim();
      const suffix = tail ? ` (stderr: ${tail.slice(-300)})` : '';
      finishError(
        new HelperError(
          'UNREACHABLE',
          `Timed out waiting for TextherHelper TEXTHER_READY (${timeoutMs}ms)${suffix}`,
        ),
      );
    }, timeoutMs);

    // Always drain stderr continuously so the 4 KiB Windows pipe buffer can NEVER fill and deadlock TextherHelper.exe
    child.stderr?.on('data', (chunk) => {
      if (done) return;
      const text = typeof Buffer !== 'undefined' && Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      stderrTail += text;
      if (stderrTail.length > MAX_STDERR_TAIL) {
        stderrTail = stderrTail.slice(-MAX_STDERR_TAIL);
      }
    });

    // Always drain stdout even after TEXTHER_READY so pipe never blocks
    child.stdout?.on('data', (chunk) => {
      if (done) return;
      const text = typeof Buffer !== 'undefined' && Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      stdoutBuf += text;
      const lines = stdoutBuf.split(/\r?\n/);
      // Keep only the incomplete last line in buffer
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('TEXTHER_READY')) {
          finishFromSession('TEXTHER_READY received but session.json missing', true);
          return;
        }
      }
      // Also check if TEXTHER_READY arrived without trailing newline yet
      if (stdoutBuf.startsWith('TEXTHER_READY') && stdoutBuf.includes('}')) {
        finishFromSession('TEXTHER_READY received but session.json missing', true);
      }
    });

    child.on('exit', (codeArg, signalArg) => {
      if (done) return;
      const code = typeof codeArg === 'number' ? codeArg : null;
      const signal = typeof signalArg === 'string' ? signalArg : null;
      if (code === 3) {
        // Exit code 3 = SingleInstanceLock held by an already-running TextherHelper instance
        finishFromSession(
          'TextherHelper exited with code 3 (already running) but session.json was missing',
          false,
        );
        return;
      }
      const tail = stderrTail.trim();
      const reason = code !== null ? `code ${code}` : signal ? `signal ${signal}` : 'unknown status';
      const detail = tail ? `: ${tail.slice(-300)}` : '';
      finishError(new HelperError('UNREACHABLE', `TextherHelper exited prematurely (${reason})${detail}`));
    });

    child.on('error', (err) => {
      finishError(new HelperError('UNREACHABLE', `Failed to launch helper: ${String(err)}`));
    });
  });
}
