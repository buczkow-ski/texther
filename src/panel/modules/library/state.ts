// spec: FEATURES §5, §6 (Library tab state: Animations Library Browse|Edit + User Library)
import { type MogrtParam } from '../../../bridge/host-types';
import type { LibraryCategoryId, LibraryItemMeta } from '../../../core/library/catalog';

export type LibrarySection = 'animations' | 'user';
export type LibraryMode = 'browse' | 'edit';
export type LibraryFilter = LibraryCategoryId | 'all' | 'favorites';

export interface LibraryItemView {
  id: string;
  name: string;
  category: string;
  path: string;
  kind?:
    | 'mogrt'
    | 'transition-mogrt'
    | 'preset'
    | 'media'
    | 'video'
    | 'audio'
    | 'sfx'
    | 'image'
    | 'prproj-sequence';
  animationId?: string;
  durationSec?: number;
  poster?: string;
  animationCss?: string;
  audioUrl?: string;
  presetSource?: string;
  meta?: LibraryItemMeta;
  onTimeline?: boolean;
  onTimelineCount?: number;
}

export interface LibraryState {
  section: LibrarySection;
  mode: LibraryMode;
  query: string;
  category: LibraryFilter;
  favoriteIds: ReadonlySet<string>;
  playingId: string | null;
  items: LibraryItemView[];
  bulkText: string;
  bulkFont: string;
  selectedMogrtCount: number;
  inspectedMogrtParams: MogrtParam[];
}

export type LibraryAction =
  | { type: 'setSection'; section: LibrarySection }
  | { type: 'setMode'; mode: LibraryMode }
  | { type: 'setQuery'; query: string }
  | { type: 'setCategory'; category: LibraryFilter }
  | { type: 'setFavorites'; ids: string[] }
  | { type: 'toggleFavorite'; id: string }
  | { type: 'setPlaying'; id: string | null }
  | { type: 'setItems'; items: LibraryItemView[] }
  | { type: 'setBulkText'; text: string }
  | { type: 'setBulkFont'; font: string }
  | { type: 'setMogrtInspection'; count: number; params: MogrtParam[] };

export function createInitialLibraryState(): LibraryState {
  return {
    section: 'animations',
    mode: 'browse',
    query: '',
    category: 'all',
    favoriteIds: new Set(),
    playingId: null,
    items: [],
    bulkText: '',
    bulkFont: 'Montserrat',
    selectedMogrtCount: 0,
    inspectedMogrtParams: [],
  };
}

export function reduceLibraryState(state: LibraryState, action: LibraryAction): LibraryState {
  switch (action.type) {
    case 'setSection':
      return { ...state, section: action.section, category: 'all', items: [] };
    case 'setMode':
      return { ...state, mode: action.mode };
    case 'setQuery':
      return { ...state, query: action.query };
    case 'setCategory':
      return { ...state, category: action.category };
    case 'setFavorites':
      return { ...state, favoriteIds: new Set(action.ids) };
    case 'toggleFavorite': {
      const favoriteIds = new Set(state.favoriteIds);
      if (favoriteIds.has(action.id)) favoriteIds.delete(action.id);
      else favoriteIds.add(action.id);
      return { ...state, favoriteIds };
    }
    case 'setPlaying':
      return { ...state, playingId: action.id };
    case 'setItems':
      return { ...state, items: action.items };
    case 'setBulkText':
      return { ...state, bulkText: action.text };
    case 'setBulkFont':
      return { ...state, bulkFont: action.font };
    case 'setMogrtInspection':
      return {
        ...state,
        selectedMogrtCount: action.count,
        inspectedMogrtParams: action.params,
      };
  }
}
