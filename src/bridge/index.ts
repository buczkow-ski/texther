// spec: ARCHITECTURE §8.2 (Bridge factory and mode detection)
import { type EventBus } from './bus-events';
import { isCepEnvironment } from './cep/cep-env';
import { createCepBridge, type CreateCepBridgeOptions } from './cep-bridge';
import { type HelperApi } from './helper-api';
import { type HostClient } from './host-api';
import { JsxVmHost } from './mock/jsx-vm-host';
import { createMockEventBus } from './mock/mock-bus';
import { MockHelper } from './mock/mock-helper';
import { MemoryFileSystem } from './mock/ppro-dom/fs';
import { type MockScenario } from './mock/ppro-dom/index';
import { LocalStorageStore } from './storage/local-storage-store';
import { MemoryStore } from './storage/memory-store';
import { type AppPaths, type FileSystem, type KvFileStore } from './storage/types';

export type BridgeMode = 'cep' | 'mock';

export interface EnvInfo {
  platform: 'win' | 'mac';
  uiLocale: string;
  extensionRoot: string;
}

export interface Bridge {
  mode: BridgeMode;
  host: HostClient;
  helper: HelperApi;
  store: KvFileStore;
  fs: FileSystem;
  paths: AppPaths;
  bus: EventBus;
  env: EnvInfo;
  mockHost?: JsxVmHost;
  mockHelper?: MockHelper;
}

export function detectMode(): BridgeMode {
  if (typeof globalThis !== 'undefined' && 'location' in globalThis) {
    const loc = (globalThis as unknown as { location?: { search?: string } }).location;
    if (loc?.search?.includes('mode=mock')) return 'mock';
  }
  return isCepEnvironment() ? 'cep' : 'mock';
}

export function createMockPaths(): AppPaths {
  return {
    dataDir: '/texther-data',
    modelsDir: '/texther-data/models',
    cacheDir: '/texther-data/cache',
    logsDir: '/texther-data/logs',
    extensionRoot: '/texther-ext',
    projectMediaDir(projectPath: string | null, kind: string): string {
      if (projectPath) {
        const idx = projectPath.replace(/\\/g, '/').lastIndexOf('/');
        const dir = idx > 0 ? projectPath.slice(0, idx) : '/projects';
        return `${dir}/Texther Media/${kind}`;
      }
      return `/texther-data/cache/media/${kind}`;
    },
  };
}

export async function createMockBridge(opts: {
  bundleSource: string;
  scenario: MockScenario;
  useLocalStorage?: boolean;
  useBroadcastChannel?: boolean;
}): Promise<Bridge> {
  const fs = new MemoryFileSystem();
  const mockHost = new JsxVmHost({ bundleSource: opts.bundleSource, scenario: opts.scenario, fs });
  const mockHelper = new MockHelper({ fs });
  const store: KvFileStore = opts.useLocalStorage ? new LocalStorageStore() : new MemoryStore();
  const bus = createMockEventBus(opts.useBroadcastChannel ?? false);
  return {
    mode: 'mock',
    host: mockHost,
    helper: mockHelper,
    store,
    fs,
    paths: createMockPaths(),
    bus,
    env: {
      platform: 'win',
      uiLocale: 'en_US',
      extensionRoot: '/texther-ext',
    },
    mockHost,
    mockHelper,
  };
}

export async function createBridge(opts?: {
  mode?: BridgeMode;
  bundleSource?: string;
  scenario?: MockScenario;
  useLocalStorage?: boolean;
  role?: CreateCepBridgeOptions['role'];
}): Promise<Bridge> {
  const mode = opts?.mode ?? detectMode();
  if (mode === 'mock') {
    if (!opts?.bundleSource || !opts?.scenario) {
      throw new Error('createBridge in mock mode requires bundleSource and scenario');
    }
    return createMockBridge({
      bundleSource: opts.bundleSource,
      scenario: opts.scenario,
      useLocalStorage: opts.useLocalStorage ?? true,
      useBroadcastChannel: true,
    });
  }

  return createCepBridge(opts?.role ? { role: opts.role } : undefined);
}
