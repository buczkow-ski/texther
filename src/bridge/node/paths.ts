// spec: ARCHITECTURE §6 (AppPaths for Windows & macOS)
import * as os from 'node:os';
import * as path from 'node:path';
import { type AppPaths } from '../storage/types';

export function resolveAppPaths(opts?: {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  homeDir?: string;
  extensionRoot?: string;
  dataDirOverride?: string;
}): AppPaths {
  const platform = opts?.platform ?? process.platform;
  const env = opts?.env ?? process.env;
  const home = opts?.homeDir ?? os.homedir();
  const extRoot = opts?.extensionRoot ?? process.cwd();

  let dataDir: string;
  let modelsDir: string;
  let cacheDir: string;
  let logsDir: string;

  if (opts?.dataDirOverride) {
    dataDir = opts.dataDirOverride;
    modelsDir = path.join(dataDir, 'models');
    cacheDir = path.join(dataDir, 'cache');
    logsDir = path.join(dataDir, 'logs');
  } else if (platform === 'win32') {
    const appData = env['APPDATA'] ?? path.join(home, 'AppData', 'Roaming');
    const localAppData = env['LOCALAPPDATA'] ?? path.join(home, 'AppData', 'Local');
    dataDir = path.join(appData, 'Texther');
    modelsDir = path.join(localAppData, 'Texther', 'models');
    cacheDir = path.join(localAppData, 'Texther', 'cache');
    logsDir = path.join(localAppData, 'Texther', 'logs');
  } else if (platform === 'darwin') {
    dataDir = path.join(home, 'Library', 'Application Support', 'Texther');
    modelsDir = path.join(home, 'Library', 'Application Support', 'Texther', 'models');
    cacheDir = path.join(home, 'Library', 'Caches', 'Texther');
    logsDir = path.join(home, 'Library', 'Logs', 'Texther');
  } else {
    const xdgConfig = env['XDG_CONFIG_HOME'] ?? path.join(home, '.config');
    const xdgCache = env['XDG_CACHE_HOME'] ?? path.join(home, '.cache');
    dataDir = path.join(xdgConfig, 'Texther');
    modelsDir = path.join(dataDir, 'models');
    cacheDir = path.join(xdgCache, 'Texther');
    logsDir = path.join(xdgCache, 'Texther', 'logs');
  }

  return {
    dataDir,
    modelsDir,
    cacheDir,
    logsDir,
    extensionRoot: extRoot,
    projectMediaDir(projectPath: string | null, kind: string): string {
      if (projectPath && projectPath.trim().length > 0) {
        return path.join(path.dirname(projectPath), 'Texther Media', kind);
      }
      return path.join(cacheDir, 'media', kind);
    },
  };
}
