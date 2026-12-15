// spec: FEATURES §0.6, ARCHITECTURE §7.1
import { deepClone } from '../util/deep-equal';
import { type AppSettings } from './schema';

export const DEFAULT_SETTINGS: Readonly<AppSettings> = {
  version: 1,
  ui: {
    language: 'auto',
    busyIndicator: 'banner',
    density: 'comfortable',
    reduceMotion: false,
    hoverPreviews: true,
    confirmDestructive: true,
    toastDurationMs: 4000,
  },
  mcp: {
    enabled: false,
    permission: 'edit',
    confirmDestructive: true,
    allowFrames: false,
  },
  helper: {
    autoStart: true,
    resident: false,
    device: 'auto',
  },
  hotkeys: {
    searchbar: 'Ctrl+Space',
    pasteImageMac: 'Ctrl+Cmd+V',
    smartPasteWin: true,
    bindings: [],
  },
  deeplinks: {
    enabled: true,
    allowUnattended: false,
  },
  transcription: {
    model: 'fast',
    language: 'auto',
    vad: true,
  },
  paths: {
    mediaFolderMode: 'project',
  },
  privacy: {
    streamerMode: false,
  },
  debug: {
    verboseLogs: false,
    mockMode: false,
  },
  tools: {},
};

export function createDefaultSettings(): AppSettings {
  return deepClone(DEFAULT_SETTINGS) as AppSettings;
}
