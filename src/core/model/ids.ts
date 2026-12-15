// spec: FEATURES §0.1, §0.4
export type ToolId =
  | 'reels-captions'
  | 'transcribe'
  | 'animated-captions'
  | 'manual-animations'
  | 'animations-library'
  | 'user-library'
  | 'searchbar'
  | 'cut-silence'
  | 'auto-censor'
  | 'paste-image'
  | 'timer'
  | 'notes'
  | 'scanner'
  | 'tracker'
  | 'zoom'
  | 'ease-keyframes'
  | 'speed-ramping'
  | 'anchor-control'
  | 'motion-to-transform';

export type TabId =
  | 'text-animate'
  | 'transcribe'
  | 'library'
  | 'search'
  | 'cut-silence'
  | 'censor'
  | 'paste'
  | 'timer'
  | 'notes'
  | 'scanner'
  | 'tracker'
  | 'zoom'
  | 'animator';

export type AnimatorTab = 'ease' | 'ramp' | 'anchor' | 'transfer';

export type ToolGroup = 'text' | 'workflow' | 'animator';

export const DEFAULT_TAB_ORDER: readonly TabId[] = [
  'text-animate',
  'transcribe',
  'library',
  'search',
  'cut-silence',
  'censor',
  'paste',
  'timer',
  'notes',
  'scanner',
  'tracker',
  'zoom',
  'animator',
] as const;

export const ALL_TOOL_IDS: readonly ToolId[] = [
  'reels-captions',
  'transcribe',
  'animated-captions',
  'manual-animations',
  'animations-library',
  'user-library',
  'searchbar',
  'cut-silence',
  'auto-censor',
  'paste-image',
  'timer',
  'notes',
  'scanner',
  'tracker',
  'zoom',
  'ease-keyframes',
  'speed-ramping',
  'anchor-control',
  'motion-to-transform',
] as const;

export interface TimeSpanSec {
  start: number;
  end: number;
}

export interface FavoriteRef {
  kind: 'command' | 'effect' | 'preset' | 'animation' | 'library' | 'macro' | 'curve' | 'zoom';
  id: string;
  addedAt: string;
}

export type CommandSource = 'searchbar' | 'hotkey' | 'deeplink' | 'macro' | 'ui' | 'mcp';

export type SearchCategory =
  | 'premiere'
  | 'videoEffect'
  | 'audioEffect'
  | 'videoTransition'
  | 'audioTransition'
  | 'preset'
  | 'animation'
  | 'library'
  | 'macro'
  | 'texther';
