// spec: ARCHITECTURE §5, FEATURES §0.4 (Registry of all 13 tabs hosting all 19 Texther tools)
import { DEFAULT_TAB_ORDER, type TabId } from '../../core/model/ids';
import { type IconName } from '../icons/icons';
import { type SplitTabHost } from '../shell/split-view';
import { type TabMeta } from '../shell/tab-bar';
import { animatorModules, animatorTabHost } from './animator/index';
import { censorModule, censorTabHost } from './censor/index';
import { cutSilenceModule, cutSilenceTabHost } from './cut-silence/index';
import { libraryModules, libraryTabHost } from './library/index';
import { notesModule, notesTabHost } from './notes/index';
import { pasteModule, pasteTabHost } from './paste/index';
import { scannerModule, scannerTabHost } from './scanner/index';
import { searchModule, searchTabHost } from './search/index';
import { textAnimateModules, textAnimateTabHost } from './text-animate/index';
import { timerModule, timerTabHost } from './timer/index';
import { trackerModule, trackerTabHost } from './tracker/index';
import { transcribeModule, transcribeTabHost } from './transcribe/index';
import { type ToolModule } from './types';
import { zoomModule, zoomTabHost } from './zoom/index';

export interface TabDefinition extends TabMeta {
  modules: ToolModule[];
}

export const TAB_ICONS: Record<TabId, IconName> = {
  'text-animate': 'captions',
  transcribe: 'waveform-text',
  library: 'library',
  search: 'search',
  'cut-silence': 'scissors-silence',
  censor: 'bleep',
  paste: 'clipboard-image',
  timer: 'timer',
  notes: 'notebook',
  scanner: 'scan',
  tracker: 'crosshair',
  zoom: 'zoom-box',
  animator: 'bezier',
};

export const ALL_TOOL_MODULES: readonly ToolModule[] = [
  ...textAnimateModules,
  transcribeModule,
  ...libraryModules,
  searchModule,
  cutSilenceModule,
  censorModule,
  pasteModule,
  timerModule,
  notesModule,
  scannerModule,
  trackerModule,
  zoomModule,
  ...animatorModules,
];

const BUILTIN_TABS: Record<TabId, SplitTabHost> = {
  'text-animate': textAnimateTabHost,
  transcribe: transcribeTabHost,
  library: libraryTabHost,
  search: searchTabHost,
  'cut-silence': cutSilenceTabHost,
  censor: censorTabHost,
  paste: pasteTabHost,
  timer: timerTabHost,
  notes: notesTabHost,
  scanner: scannerTabHost,
  tracker: trackerTabHost,
  zoom: zoomTabHost,
  animator: animatorTabHost,
};

const customTabs = new Map<TabId, SplitTabHost>();

export function registerTabHost(host: SplitTabHost): void {
  customTabs.set(host.tabId, host);
}

export function getRegisteredTabs(): SplitTabHost[] {
  return DEFAULT_TAB_ORDER.map((tabId) => customTabs.get(tabId) ?? BUILTIN_TABS[tabId]);
}
