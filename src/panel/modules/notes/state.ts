// spec: FEATURES §12 (Notes tab state)
import { type Note } from '../../../core/notes/model';

export interface NotesState {
  sequenceId: string | null;
  feedbackDraft: string;
  noteDraft: string;
  notes: Note[];
}

export type NotesAction =
  | { type: 'setSequenceId'; sequenceId: string | null }
  | { type: 'setFeedbackDraft'; text: string }
  | { type: 'setNoteDraft'; text: string }
  | { type: 'setNotes'; notes: Note[] }
  | { type: 'addNotes'; items: Note[] }
  | { type: 'toggleDone'; id: string; updatedAt: string }
  | { type: 'deleteNote'; id: string };

export function createInitialNotesState(): NotesState {
  return {
    sequenceId: null,
    feedbackDraft: '',
    noteDraft: '',
    notes: [],
  };
}

export function reduceNotesState(state: NotesState, action: NotesAction): NotesState {
  switch (action.type) {
    case 'setSequenceId':
      return { ...state, sequenceId: action.sequenceId };
    case 'setFeedbackDraft':
      return { ...state, feedbackDraft: action.text };
    case 'setNoteDraft':
      return { ...state, noteDraft: action.text };
    case 'setNotes':
      return { ...state, notes: action.notes };
    case 'addNotes':
      return { ...state, notes: [...state.notes, ...action.items] };
    case 'toggleDone':
      return {
        ...state,
        notes: state.notes.map((n) =>
          n.id === action.id ? { ...n, done: !n.done, updatedAt: action.updatedAt } : n,
        ),
      };
    case 'deleteNote':
      return {
        ...state,
        notes: state.notes.filter((n) => n.id !== action.id),
      };
  }
}
