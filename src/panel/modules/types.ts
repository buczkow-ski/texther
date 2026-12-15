// spec: ARCHITECTURE §5 (ToolModule, ToolInstance, ToolContext)
import { type EventBus, type ToastSpec } from '../../bridge/bus-events';
import { type HelperApi } from '../../bridge/helper-api';
import { type HostClient } from '../../bridge/host-api';
import { type HostCapabilities, type SequenceSummary } from '../../bridge/host-types';
import { type SettingsStore } from '../../bridge/storage/settings-store';
import { type AppPaths, type FileSystem, type KvFileStore } from '../../bridge/storage/types';
import { type CommandSource, type SearchCategory, type TabId, type ToolGroup, type ToolId } from '../../core/model/ids';
import { type UndoHistory } from '../../core/undo/history';
import { type IconName } from '../icons/icons';
import { type I18n } from '../i18n/index';

export interface Clock {
  now(): number;
}

export interface BusyRunOptions {
  cancellable?: boolean;
  owner?: ToolId | 'mcp' | 'system';
  jobId?: string;
}

export interface BusyProgressReporter {
  setProgress(progress: number, stage?: string, etaMs?: number): void;
  setLabel(label: string): void;
}

export interface BusyController {
  run<T>(
    label: string,
    fn: (signal: AbortSignal, report: BusyProgressReporter) => Promise<T>,
    opts?: BusyRunOptions,
  ): Promise<T>;
  cancelCurrent(): void;
  isBusy(): boolean;
}

export interface ToastController {
  show(spec: ToastSpec): void;
  info(title: string, body?: string): void;
  success(title: string, body?: string): void;
  warning(title: string, body?: string): void;
  error(title: string, body?: string, detail?: string): void;
}

export interface CommandDescriptor {
  id: string;
  titleKey: string;
  category: SearchCategory;
  keywords?: string[];
  run?: (ctx: ToolContext, args?: Record<string, unknown>, source?: CommandSource) => Promise<void> | void;
}

export interface DeepLinkRoute {
  path: string;
  handler: (params: Record<string, string>, ctx: ToolContext) => Promise<void> | void;
}

export interface ToolContext {
  host: HostClient;
  helper: HelperApi;
  store: KvFileStore;
  settings: SettingsStore;
  bus: EventBus;
  busy: BusyController;
  toast: ToastController;
  undo: UndoHistory;
  caps: HostCapabilities;
  i18n: I18n;
  paths: AppPaths;
  fs: FileSystem;
  clock: Clock;
  openTab?: (tab: TabId) => void;
}

export interface ToolInstance {
  unmount(): void;
  onVisible?(): void;
  onHidden?(): void;
  onSequenceChanged?(s: SequenceSummary | null): void;
  onLocaleChanged?(i18n: I18n): void;
}

export interface ToolModule {
  id: ToolId;
  tabId: TabId;
  titleKey: string;
  icon: IconName;
  group: ToolGroup;
  requires: {
    helper?: boolean;
    caps?: (keyof HostCapabilities)[];
    native?: ('extendScriptLib' | 'controlSurface' | 'importer')[];
  };
  mount(el: HTMLElement, ctx: ToolContext): ToolInstance;
  commands?: CommandDescriptor[];
  deepLinks?: DeepLinkRoute[];
}
