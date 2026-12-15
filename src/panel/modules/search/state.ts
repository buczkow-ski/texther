// spec: FEATURES §7 (SearchBar settings, Shortcuts, Macros, Deep Links tab state)
import { type TxMacro } from '../../../core/macros/schema';

export type SearchSubtab = 'palette' | 'shortcuts' | 'macros' | 'deeplinks';

export interface SearchTabState {
  subtab: SearchSubtab;
  query: string;
  shortcutSearchbar: string;
  macroName: string;
  macroStepCommandId: string;
  editingMacroId: string | null;
  macros: TxMacro[];
  deepLinkTarget: string;
  deepLinkPreview: string;
}

export type SearchTabAction =
  | { type: 'setSubtab'; subtab: SearchSubtab }
  | { type: 'setQuery'; query: string }
  | { type: 'setShortcutSearchbar'; value: string }
  | { type: 'setMacroName'; name: string }
  | { type: 'setMacroStepCommandId'; commandId: string }
  | { type: 'setEditingMacroId'; id: string | null }
  | { type: 'setMacros'; macros: TxMacro[] }
  | { type: 'setDeepLinkTarget'; target: string; preview: string }
  | { type: 'setDeepLinkPreview'; url: string };

export function createInitialSearchTabState(): SearchTabState {
  return {
    subtab: 'palette',
    query: '',
    shortcutSearchbar: 'Ctrl+Space',
    macroName: 'My Macro',
    macroStepCommandId: 'tx.project.save',
    editingMacroId: null,
    macros: [],
    deepLinkTarget: 'tool:transcribe',
    deepLinkPreview: 'texther://tool/transcribe',
  };
}

export function reduceSearchTabState(state: SearchTabState, action: SearchTabAction): SearchTabState {
  switch (action.type) {
    case 'setSubtab':
      return { ...state, subtab: action.subtab };
    case 'setQuery':
      return { ...state, query: action.query };
    case 'setShortcutSearchbar':
      return { ...state, shortcutSearchbar: action.value };
    case 'setMacroName':
      return { ...state, macroName: action.name };
    case 'setMacroStepCommandId':
      return { ...state, macroStepCommandId: action.commandId };
    case 'setEditingMacroId':
      return { ...state, editingMacroId: action.id };
    case 'setMacros':
      return { ...state, macros: action.macros };
    case 'setDeepLinkTarget':
      return { ...state, deepLinkTarget: action.target, deepLinkPreview: action.preview };
    case 'setDeepLinkPreview':
      return { ...state, deepLinkPreview: action.url };
  }
}
