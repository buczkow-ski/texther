// spec: FEATURES §0.6, ARCHITECTURE §7.1, MCP_INTEGRATION §4, LOCALIZATION §2
import { type ToolId } from '../model/ids';

export interface HotkeyBindingSetting {
  id: string;
  accelerator: string;
  scope: 'adobe-foreground' | 'premiere-foreground' | 'global';
  commandId?: string;
}

export interface AppSettings {
  version: 1;
  ui: {
    language: 'auto' | 'en' | 'pl';
    busyIndicator: 'off' | 'banner' | 'glow';
    density: 'compact' | 'comfortable';
    reduceMotion: boolean;
    hoverPreviews: boolean;
    confirmDestructive: boolean;
    toastDurationMs: number;
  };
  mcp: {
    enabled: boolean;
    permission: 'read' | 'edit' | 'full';
    confirmDestructive: boolean;
    allowFrames: boolean;
  };
  helper: {
    autoStart: boolean;
    customPath?: string;
    resident: boolean;
    device: 'auto' | 'cpu' | 'gpu';
    threads?: number;
  };
  hotkeys: {
    searchbar: string;
    pasteImageMac: string;
    smartPasteWin: boolean;
    bindings: HotkeyBindingSetting[];
  };
  deeplinks: {
    enabled: boolean;
    allowUnattended: boolean;
  };
  transcription: {
    model: 'fast' | 'precise';
    language: 'auto' | string;
    vad: boolean;
  };
  paths: {
    mediaFolderMode: 'project' | 'cache';
    sfxFolder?: string;
    whooshFolder?: string;
  };
  privacy: {
    streamerMode: boolean;
  };
  debug: {
    verboseLogs: boolean;
    mockMode: boolean;
  };
  tools: Partial<Record<ToolId, { lastUsed?: unknown }>>;
}
