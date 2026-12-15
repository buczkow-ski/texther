// spec: FEATURES §2, §2.9, LOCALIZATION §3 (Transcribe & shared Caption Editor state)
import { type CaptionSet } from '../../../core/captionset/model';

export type CaptionRenderFormat = 'raster' | 'srt';

export interface TranscribeState {
  model: 'fast' | 'precise';
  language: string;
  rangeMode: 'whole' | 'inout';
  glossary: string;
  renderFormat: CaptionRenderFormat;
  canCreateCaptionTrack: boolean;
  busy: boolean;
  captionSets: CaptionSet[];
  activeSetId: string | null;
  externalUpdateBanner: { revision: number; byClient?: string } | null;
  draftEdits: Record<string, string>;
}

export type TranscribeAction =
  | { type: 'setModel'; model: 'fast' | 'precise' }
  | { type: 'setLanguage'; language: string }
  | { type: 'setRangeMode'; rangeMode: 'whole' | 'inout' }
  | { type: 'setGlossary'; glossary: string }
  | { type: 'setRenderFormat'; renderFormat: CaptionRenderFormat }
  | { type: 'setBusy'; busy: boolean }
  | { type: 'setCaptionSets'; sets: CaptionSet[]; selectId?: string }
  | { type: 'selectSet'; id: string | null }
  | { type: 'setDraftEdit'; segmentId: string; text: string }
  | { type: 'clearDrafts' }
  | { type: 'setExternalBanner'; banner: { revision: number; byClient?: string } | null };

export function createInitialTranscribeState(opts?: { canCreateCaptionTrack?: boolean }): TranscribeState {
  return {
    model: 'fast',
    language: 'auto',
    rangeMode: 'whole',
    glossary: '',
    renderFormat: 'raster',
    canCreateCaptionTrack: Boolean(opts?.canCreateCaptionTrack),
    busy: false,
    captionSets: [],
    activeSetId: null,
    externalUpdateBanner: null,
    draftEdits: {},
  };
}

export function reduceTranscribeState(state: TranscribeState, action: TranscribeAction): TranscribeState {
  switch (action.type) {
    case 'setModel':
      return { ...state, model: action.model };
    case 'setLanguage':
      return { ...state, language: action.language };
    case 'setRangeMode':
      return { ...state, rangeMode: action.rangeMode };
    case 'setGlossary':
      return { ...state, glossary: action.glossary };
    case 'setRenderFormat':
      return { ...state, renderFormat: action.renderFormat };
    case 'setBusy':
      return { ...state, busy: action.busy };
    case 'setCaptionSets': {
      const activeSetId = action.selectId ?? state.activeSetId ?? action.sets[0]?.id ?? null;
      return { ...state, captionSets: action.sets, activeSetId };
    }
    case 'selectSet':
      return { ...state, activeSetId: action.id, draftEdits: {}, externalUpdateBanner: null };
    case 'setDraftEdit':
      return { ...state, draftEdits: { ...state.draftEdits, [action.segmentId]: action.text } };
    case 'clearDrafts':
      return { ...state, draftEdits: {}, externalUpdateBanner: null };
    case 'setExternalBanner':
      return { ...state, externalUpdateBanner: action.banner };
  }
}
