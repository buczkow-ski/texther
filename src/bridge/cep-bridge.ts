// spec: ARCHITECTURE §8.2 (Production CEP bridge — strictly zero mock or new Function imports)
import { type EventBus } from './bus-events';
import { getCepNodeRequire, getCsInterface, isCepEnvironment } from './cep/cep-env';
export { getCsInterface, isCepEnvironment };
import { CepHost } from './cep/cep-host';
import { createCepDialogs, type FileDialogApi } from './cep/dialogs';
import { createCepEventBus } from './cep/event-bus';
import { CepHelperClient, type HelperClientRole } from './cep/helper-client';
import { readSessionFile, resolveHelperBinaryPath, spawnTextherHelper } from './cep/helper-launcher';
import { type HelperApi } from './helper-api';
import { type HostClient } from './host-api';
import { CepNodeFileStore } from './storage/cep-node-store';
import { LocalStorageStore } from './storage/local-storage-store';
import { type AppPaths, type FileSystem, type KvFileStore } from './storage/types';

export interface CepBridge {
  mode: 'cep';
  host: HostClient;
  helper: HelperApi;
  store: KvFileStore;
  fs: FileSystem;
  paths: AppPaths;
  bus: EventBus;
  dialogs: FileDialogApi;
  env: {
    platform: 'win' | 'mac';
    uiLocale: string;
    extensionRoot: string;
  };
}

export interface CreateCepBridgeOptions {
  role?: HelperClientRole;
}

interface NodeFsLike {
  promises: {
    readFile(p: string, enc?: string): Promise<string | Uint8Array>;
    writeFile(p: string, d: string | Uint8Array): Promise<void>;
    mkdir(p: string, opts?: { recursive?: boolean }): Promise<void>;
    readdir(p: string): Promise<string[]>;
    stat(p: string): Promise<{ size: number; mtimeMs: number; isDirectory(): boolean }>;
    unlink(p: string): Promise<void>;
    rm?(p: string, opts?: { recursive?: boolean; force?: boolean }): Promise<void>;
    access(p: string): Promise<void>;
  };
}

export function joinPath(...segments: string[]): string {
  const filtered = segments.filter((s) => s.length > 0);
  if (filtered.length === 0) return '';
  const useWin = filtered.some((s) => s.includes('\\') || /^[a-zA-Z]:/.test(s));
  if (useWin) {
    const parts = filtered
      .map((s, idx) => {
        const norm = s.replace(/\//g, '\\');
        if (idx === 0) {
          if (/^[a-zA-Z]:\\*$/.test(norm)) return norm.slice(0, 2);
          return norm.replace(/\\+$/, '');
        }
        return norm.replace(/^\\+|\\+$/g, '');
      })
      .filter((s) => s.length > 0);
    if (parts.length === 1 && /^[a-zA-Z]:$/.test(parts[0]!)) {
      return `${parts[0]}\\`;
    }
    return parts.join('\\');
  }
  return filtered.join('/').replace(/\/+/g, '/');
}

export function dirnamePath(p: string): string {
  if (!p) return '.';
  const isWin = p.includes('\\') || /^[a-zA-Z]:/.test(p);
  if (isWin) {
    const norm = p.replace(/\//g, '\\');
    const driveMatch = /^([a-zA-Z]:)/.exec(norm);
    if (driveMatch) {
      const drive = driveMatch[1]!;
      const rest = norm.slice(2).replace(/\\+$/, '');
      if (!rest) return `${drive}\\`;
      const idx = rest.lastIndexOf('\\');
      if (idx <= 0) return `${drive}\\`;
      return `${drive}${rest.slice(0, idx)}`;
    }
    const trimmed = norm.replace(/\\+$/, '');
    const idx = trimmed.lastIndexOf('\\');
    if (idx < 0) return '.';
    if (idx === 0) return '\\';
    return trimmed.slice(0, idx);
  }
  const trimmed = p.replace(/\/+$/, '');
  if (!trimmed) return '/';
  const idx = trimmed.lastIndexOf('/');
  if (idx < 0) return '.';
  if (idx === 0) return '/';
  return trimmed.slice(0, idx);
}

export function basenamePath(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}

function createCepFs(): FileSystem {
  const req = getCepNodeRequire();
  const nodeFs = req ? (req('fs') as NodeFsLike | undefined) : undefined;
  if (nodeFs?.promises) {
    return {
      async exists(p: string): Promise<boolean> {
        try {
          await nodeFs.promises.access(p);
          return true;
        } catch {
          return false;
        }
      },
      async readText(p: string): Promise<string> {
        return String(await nodeFs.promises.readFile(p, 'utf8'));
      },
      async readBinary(p: string): Promise<Uint8Array> {
        const res = await nodeFs.promises.readFile(p);
        return typeof res === 'string' ? new TextEncoder().encode(res) : new Uint8Array(res);
      },
      async writeText(p: string, content: string): Promise<void> {
        const dir = dirnamePath(p);
        if (dir && dir !== '.') {
          await nodeFs.promises.mkdir(dir, { recursive: true });
        }
        await nodeFs.promises.writeFile(p, content);
      },
      async writeBinary(p: string, bytes: Uint8Array): Promise<void> {
        const dir = dirnamePath(p);
        if (dir && dir !== '.') {
          await nodeFs.promises.mkdir(dir, { recursive: true });
        }
        await nodeFs.promises.writeFile(p, bytes);
      },
      async mkdir(p: string): Promise<void> {
        await nodeFs.promises.mkdir(p, { recursive: true });
      },
      async remove(p: string): Promise<void> {
        try {
          if (typeof nodeFs.promises.rm === 'function') {
            await nodeFs.promises.rm(p, { recursive: true, force: true });
          } else {
            await nodeFs.promises.unlink(p);
          }
        } catch (err) {
          const code = (err as { code?: string } | null)?.code;
          if (code === 'ENOENT') return;
          throw err;
        }
      },
      async listDir(p: string): Promise<string[]> {
        return nodeFs.promises.readdir(p);
      },
      async stat(p: string): Promise<{ size: number; mtimeMs: number; isDirectory: boolean } | null> {
        try {
          const s = await nodeFs.promises.stat(p);
          return { size: s.size, mtimeMs: s.mtimeMs, isDirectory: s.isDirectory() };
        } catch {
          return null;
        }
      },
      join: joinPath,
      dirname: dirnamePath,
      basename: basenamePath,
    };
  }
  const mem = new Map<string, Uint8Array>();
  return {
    async exists(p: string): Promise<boolean> {
      return mem.has(p);
    },
    async readText(p: string): Promise<string> {
      const v = mem.get(p);
      if (!v) throw new Error(`ENOENT: ${p}`);
      return new TextDecoder().decode(v);
    },
    async readBinary(p: string): Promise<Uint8Array> {
      const v = mem.get(p);
      if (!v) throw new Error(`ENOENT: ${p}`);
      return v;
    },
    async writeText(p: string, content: string): Promise<void> {
      mem.set(p, new TextEncoder().encode(content));
    },
    async writeBinary(p: string, bytes: Uint8Array): Promise<void> {
      mem.set(p, new Uint8Array(bytes));
    },
    async mkdir(): Promise<void> {
      // no-op
    },
    async remove(p: string): Promise<void> {
      mem.delete(p);
    },
    async listDir(): Promise<string[]> {
      return [];
    },
    async stat(p: string): Promise<{ size: number; mtimeMs: number; isDirectory: boolean } | null> {
      const v = mem.get(p);
      return v ? { size: v.byteLength, mtimeMs: Date.now(), isDirectory: false } : null;
    },
    join: joinPath,
    dirname: dirnamePath,
    basename: basenamePath,
  };
}

function getEnvVar(name: string): string | null {
  const req = getCepNodeRequire();
  if (!req) return null;
  try {
    const proc = req('process') as { env?: Record<string, string | undefined> } | undefined;
    const val = proc?.env?.[name];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function createCepBridge(opts?: CreateCepBridgeOptions): CepBridge {
  const cs = getCsInterface();
  if (!cs) {
    throw new Error('CSInterface is not available in CEP mode');
  }
  const envInfo = cs.getHostEnvironment();
  const isMac = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');
  const platform: 'win' | 'mac' = isMac ? 'mac' : 'win';
  const extId = cs.getExtensionID?.() ?? '';
  const role: HelperClientRole = opts?.role ?? (extId.endsWith('.background') ? 'background' : 'panel');
  const extensionRoot = cs.getSystemPath('extension') || '.';
  const host = new CepHost(cs, 30000, joinPath(extensionRoot, 'jsx', 'texther.jsx'));
  const bus = createCepEventBus(cs);

  const userData = cs.getSystemPath('userData') || '.';
  const dataDir = joinPath(userData, 'Texther');

  // Unify modelsDir/cacheDir/logsDir with native helper paths_win.cpp (Roaming for settings/run, Local for models/cache/logs on Windows)
  const localAppData = platform === 'win' ? getEnvVar('LOCALAPPDATA') : null;
  const roamingAppData = platform === 'win' ? getEnvVar('APPDATA') : null;
  const localBase = localAppData ? joinPath(localAppData, 'Texther') : dataDir;
  const isDefaultWindowsRoaming =
    platform === 'win' &&
    roamingAppData !== null &&
    joinPath(roamingAppData, 'Texther').toLowerCase() === dataDir.toLowerCase();

  const modelsDir = joinPath(localBase, 'models');
  const cacheDir = joinPath(localBase, 'cache');
  const logsDir = joinPath(localBase, 'logs');

  const paths: AppPaths = {
    dataDir,
    modelsDir,
    cacheDir,
    logsDir,
    extensionRoot,
    projectMediaDir(projectPath: string | null, kind: string): string {
      if (projectPath) {
        const dir = dirnamePath(projectPath);
        if (dir && dir !== '.') {
          return joinPath(dir, 'Texther Media', kind);
        }
      }
      return joinPath(cacheDir, 'media', kind);
    },
  };

  const helper = new CepHelperClient({
    role,
    loadSession: () => readSessionFile(dataDir),
    spawnHelper: () =>
      spawnTextherHelper({
        helperPath: resolveHelperBinaryPath(extensionRoot, platform),
        dataDir,
        role,
        omitDataDirArg: isDefaultWindowsRoaming,
      }),
  });

  const store: KvFileStore = getCepNodeRequire() ? new CepNodeFileStore(dataDir) : new LocalStorageStore();

  return {
    mode: 'cep',
    host,
    helper,
    store,
    fs: createCepFs(),
    paths,
    bus,
    dialogs: createCepDialogs(),
    env: {
      platform,
      uiLocale: envInfo.appUILocale ?? 'en_US',
      extensionRoot,
    },
  };
}
