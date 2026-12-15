// spec: FEATURES §12 (Notes tab DOM view — preserves textarea/input focus across state updates)
import { createButton, type ButtonProps, type ComponentHandle } from '../../components/controls';
import { type I18n } from '../../i18n/index';
import { type NotesController } from './controller';

interface NotesViewRefs {
  ctrl: NotesController;
  root: HTMLDivElement;
  feedbackTa: HTMLTextAreaElement;
  extractBtn: ComponentHandle<ButtonProps>;
  syncBtn: ComponentHandle<ButtonProps>;
  noteInput: HTMLInputElement;
  addBtn: ComponentHandle<ButtonProps>;
  listWrap: HTMLDivElement;
  getI18n: () => I18n;
  setI18n: (next: I18n) => void;
}

const VIEW_REFS = new WeakMap<HTMLElement, NotesViewRefs>();

function mountNotesDom(container: HTMLElement, ctrl: NotesController, initialI18n: I18n): NotesViewRefs {
  let currentI18n = initialI18n;
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-notes';

  const card = document.createElement('div');
  card.className = 'tx-card tx-col';

  const feedbackTa = document.createElement('textarea');
  feedbackTa.className = 'tx-textarea';
  feedbackTa.rows = 4;
  feedbackTa.addEventListener('input', () => {
    ctrl.dispatch({ type: 'setFeedbackDraft', text: feedbackTa.value });
  });
  card.appendChild(feedbackTa);

  const feedbackRow = document.createElement('div');
  feedbackRow.className = 'tx-row';
  const extractBtn = createButton({
    label: currentI18n.t('notes.extract'),
    variant: 'primary',
    onClick: () => {
      void ctrl.extractFromDraft().catch(() => {});
    },
  });
  const syncBtn = createButton({
    label: currentI18n.t('notes.syncMarkers'),
    variant: 'ghost',
    disabled: true,
    onClick: () => {
      void ctrl.syncMarkers().catch(() => {});
    },
  });
  feedbackRow.append(extractBtn.el, syncBtn.el);
  card.appendChild(feedbackRow);

  const addRow = document.createElement('div');
  addRow.className = 'tx-row tx-tool-notes__add-row';
  const noteInput = document.createElement('input');
  noteInput.type = 'text';
  noteInput.className = 'tx-input';
  noteInput.addEventListener('input', () => {
    ctrl.dispatch({ type: 'setNoteDraft', text: noteInput.value });
  });
  noteInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      void ctrl.addNoteAtPlayhead().catch(() => {});
    }
  });
  const addBtn = createButton({
    label: currentI18n.t('notes.addNote'),
    variant: 'secondary',
    onClick: () => {
      void ctrl.addNoteAtPlayhead().catch(() => {});
    },
  });
  addRow.append(noteInput, addBtn.el);
  card.appendChild(addRow);

  root.appendChild(card);

  const listWrap = document.createElement('div');
  listWrap.className = 'tx-col tx-tool-notes__list';
  root.appendChild(listWrap);

  container.appendChild(root);

  const refs: NotesViewRefs = {
    ctrl,
    root,
    feedbackTa,
    extractBtn,
    syncBtn,
    noteInput,
    addBtn,
    listWrap,
    getI18n: () => currentI18n,
    setI18n: (next) => {
      currentI18n = next;
    },
  };
  VIEW_REFS.set(container, refs);
  return refs;
}

export function renderNotesView(container: HTMLElement, ctrl: NotesController, i18n: I18n): void {
  const s = ctrl.getState();
  let refs = VIEW_REFS.get(container);
  if (!refs || refs.ctrl !== ctrl || !container.contains(refs.root)) {
    refs = mountNotesDom(container, ctrl, i18n);
  }
  refs.setI18n(i18n);

  // Sync labels & placeholders without replacing focused text inputs
  refs.feedbackTa.placeholder = i18n.t('notes.pasteFeedback');
  if (document.activeElement !== refs.feedbackTa && refs.feedbackTa.value !== s.feedbackDraft) {
    refs.feedbackTa.value = s.feedbackDraft;
  }

  refs.noteInput.placeholder = i18n.t('notes.notePlaceholder');
  if (document.activeElement !== refs.noteInput && refs.noteInput.value !== s.noteDraft) {
    refs.noteInput.value = s.noteDraft;
  }

  refs.extractBtn.update({ label: i18n.t('notes.extract') });
  refs.addBtn.update({ label: i18n.t('notes.addNote') });
  refs.syncBtn.update({
    label: i18n.t('notes.syncMarkers'),
    disabled: s.notes.length === 0,
  });

  // Re-render only the notes list container
  refs.listWrap.innerHTML = '';
  if (s.notes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tx-caption';
    empty.textContent = i18n.t('notes.empty');
    refs.listWrap.appendChild(empty);
    return;
  }

  for (const note of s.notes) {
    const itemRow = document.createElement('div');
    itemRow.className = 'tx-row tx-tool-notes__item';
    if (note.done) itemRow.dataset['done'] = 'true';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'tx-tool-notes__check';
    cb.checked = note.done;
    cb.setAttribute('aria-label', i18n.t('notes.markDone'));
    cb.addEventListener('change', () => {
      void ctrl.toggleNoteDone(note.id).catch(() => {});
    });

    const tcText = note.tcSec !== undefined ? `${note.tcSec.toFixed(1)}s — ` : '';
    const jumpBtn = createButton({
      label: `${tcText}${note.text}`,
      variant: 'ghost',
      onClick: () => {
        void ctrl.jumpToNote(note).catch(() => {});
      },
    });
    jumpBtn.el.classList.add('tx-tool-notes__jump');

    const delBtn = createButton({
      icon: 'trash',
      variant: 'ghost',
      ariaLabel: i18n.t('notes.deleteNote'),
      onClick: () => {
        void ctrl.deleteNote(note.id).catch(() => {});
      },
    });

    itemRow.append(cb, jumpBtn.el, delBtn.el);
    refs.listWrap.appendChild(itemRow);
  }
}
