// spec: FEATURES §12, LOCALIZATION §3.4 (Notes controller: 27-language feedback extraction, per-sequence persistence, two-way marker sync via diffMarkers)
import { isSafeId } from '../../../core/mcp/types';
import { extractFeedback } from '../../../core/notes/extract';
import {
  createEmptyNotebookSet,
  validateNotebookSet,
  type MarkerColor,
  type Note,
  type NotebookSet,
} from '../../../core/notes/model';
import { diffMarkers, extractMarkerNoteId } from '../../../core/notes/sync';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { createId } from '../../../core/util/ids';
import { type ToolContext } from '../types';
import {
  createInitialNotesState,
  reduceNotesState,
  type NotesAction,
  type NotesState,
} from './state';

export interface NotesController {
  getState(): NotesState;
  dispatch(action: NotesAction): void;
  subscribe(fn: () => void): () => void;
  load(sequenceId?: string | null): Promise<void>;
  extractFromDraft(): Promise<number>;
  addNoteAtPlayhead(text?: string): Promise<Note | null>;
  toggleNoteDone(id: string): Promise<void>;
  deleteNote(id: string): Promise<void>;
  syncMarkers(): Promise<number>;
  jumpToNote(note: Note): Promise<void>;
}

const DEFAULT_NOTEBOOK_COLOR: MarkerColor = 'yellow';

function notesStoreKey(sequenceId: string): string {
  return isSafeId(sequenceId) ? `notes/${sequenceId}.json` : 'notes/default.json';
}

function syncMetaStoreKey(sequenceId: string): string {
  return isSafeId(sequenceId) ? `notes/${sequenceId}.sync.json` : 'notes/default.sync.json';
}

export function createNotesController(ctx: ToolContext): NotesController {
  let state = createInitialNotesState();
  let notebookColor: MarkerColor = DEFAULT_NOTEBOOK_COLOR;
  let lastSyncedAt: Record<string, string> = {};
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: NotesAction): void => {
    state = reduceNotesState(state, action);
    notify();
  };

  const resolveActiveSequence = async (
    explicitId?: string | null,
  ): Promise<{ sequenceId: string; name: string; fps: number } | null> => {
    if (explicitId) {
      try {
        const active = await ctx.host.call('sequence.active');
        if (active && active.sequenceId === explicitId) {
          return { sequenceId: active.sequenceId, name: active.name, fps: active.fps };
        }
      } catch {
        // fallback
      }
      return { sequenceId: explicitId, name: explicitId, fps: 25 };
    }
    const active = await ctx.host.call('sequence.active');
    if (!active) return null;
    return { sequenceId: active.sequenceId, name: active.name, fps: active.fps };
  };

  const persist = async (seqId: string, notes: Note[], seqName?: string): Promise<void> => {
    let projectKey = 'unsaved';
    try {
      const proj = await ctx.host.call('project.info');
      projectKey = proj?.path ?? proj?.name ?? 'unsaved';
    } catch {
      // ignore
    }
    const nbId = `nb_${seqId}`;
    const key = notesStoreKey(seqId);
    await ctx.store.update<NotebookSet>(
      key,
      () => {
        const set = createEmptyNotebookSet(projectKey, nbId, seqName || 'Notes');
        if (set.notebooks[0]) {
          set.notebooks[0].color = notebookColor;
          set.notebooks[0].sequenceId = seqId;
        }
        return set;
      },
      (draft) => {
        let nb =
          draft.notebooks.find((b) => b.id === draft.activeId) ??
          draft.notebooks.find((b) => b.id === nbId) ??
          draft.notebooks[0];
        if (!nb) {
          nb = {
            id: nbId,
            name: seqName || 'Notes',
            color: notebookColor,
            sequenceId: seqId,
            notes: [],
          };
          draft.notebooks.push(nb);
          draft.activeId = nb.id;
        }
        nb.notes = notes;
        if (!nb.sequenceId) nb.sequenceId = seqId;
      },
    );
    await ctx.store.writeJson(syncMetaStoreKey(seqId), lastSyncedAt);
  };

  const load = async (explicitSequenceId?: string | null): Promise<void> => {
    const seq = await resolveActiveSequence(explicitSequenceId);
    if (!seq) {
      lastSyncedAt = {};
      notebookColor = DEFAULT_NOTEBOOK_COLOR;
      state = { ...state, sequenceId: null, notes: [] };
      notify();
      return;
    }
    const raw = await ctx.store.readJson<unknown>(notesStoreKey(seq.sequenceId), () => null);
    const validated = raw ? validateNotebookSet(raw) : null;
    let loadedNotes: Note[] = [];
    if (validated?.ok) {
      const nb =
        validated.value.notebooks.find((b) => b.id === validated.value.activeId) ??
        validated.value.notebooks[0];
      if (nb) {
        loadedNotes = nb.notes;
        notebookColor = nb.color;
      }
    } else if (Array.isArray(raw)) {
      loadedNotes = raw as Note[];
    }
    const meta = await ctx.store.readJson<Record<string, string>>(
      syncMetaStoreKey(seq.sequenceId),
      () => ({}),
    );
    lastSyncedAt = meta && typeof meta === 'object' ? { ...meta } : {};
    state = { ...state, sequenceId: seq.sequenceId, notes: loadedNotes };
    notify();
  };

  const extractFromDraft = async (): Promise<number> => {
    const active = await ctx.host.call('sequence.active');
    const fps = active?.fps ?? 25;
    const extracted = extractFeedback(state.feedbackDraft, { languages: 'auto', fps });
    const nowIso = new Date(ctx.clock.now()).toISOString();
    const items: Note[] = extracted.map((f) => ({
      id: createId('note'),
      tcSec: f.tcSec,
      ...(f.endSec !== undefined ? { endSec: f.endSec } : {}),
      text: f.text,
      done: false,
      source: 'feedback',
      createdAt: nowIso,
      updatedAt: nowIso,
    }));
    const nextNotes = [...state.notes, ...items];
    const seqId = active?.sequenceId ?? state.sequenceId;
    state = { ...state, ...(seqId ? { sequenceId: seqId } : {}), notes: nextNotes };
    notify();
    if (seqId) {
      await persist(seqId, nextNotes, active?.name);
    }
    ctx.toast.success(ctx.i18n.t('notes.title'), `${items.length}`);
    return items.length;
  };

  const addNoteAtPlayhead = async (text?: string): Promise<Note | null> => {
    const active = await ctx.host.call('sequence.active');
    if (!active) {
      ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
      return null;
    }
    const ticks = await ctx.host.call('sequence.playhead.get');
    const nowIso = new Date(ctx.clock.now()).toISOString();
    const rawText = (text !== undefined ? text : state.noteDraft).trim();
    const finalText = rawText || ctx.i18n.t('notes.defaultNote');
    const item: Note = {
      id: createId('note'),
      tcSec: Math.round(ticksToSeconds(BigInt(ticks)) * 1000) / 1000,
      text: finalText,
      done: false,
      source: 'manual',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const nextNotes = [...state.notes, item];
    state = {
      ...state,
      sequenceId: active.sequenceId,
      noteDraft: text === undefined ? '' : state.noteDraft,
      notes: nextNotes,
    };
    notify();
    await persist(active.sequenceId, nextNotes, active.name);
    return item;
  };

  const toggleNoteDone = async (id: string): Promise<void> => {
    const nowIso = new Date(ctx.clock.now()).toISOString();
    dispatch({ type: 'toggleDone', id, updatedAt: nowIso });
    const seqId = state.sequenceId ?? (await ctx.host.call('sequence.active'))?.sequenceId ?? null;
    if (seqId) {
      await persist(seqId, state.notes);
    }
  };

  const deleteNote = async (id: string): Promise<void> => {
    dispatch({ type: 'deleteNote', id });
    delete lastSyncedAt[id];
    const seqId = state.sequenceId ?? (await ctx.host.call('sequence.active'))?.sequenceId ?? null;
    if (seqId) {
      await persist(seqId, state.notes);
    }
  };

  const syncMarkers = async (): Promise<number> => {
    const active = await ctx.host.call('sequence.active');
    if (!active) {
      ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
      return 0;
    }
    const existingMarkers = await ctx.host.call('marker.list', { sequenceId: active.sequenceId });
    const nowIso = new Date(ctx.clock.now()).toISOString();
    const diff = diffMarkers(state.notes, existingMarkers, {
      notebookColor,
      nowIso,
      lastSyncedAt,
    });

    const toUpsert = [...diff.create, ...diff.update];
    const guidByNoteId = new Map<string, string>();
    let upsertedCount = 0;

    if (toUpsert.length > 0) {
      const created = await ctx.host.call('marker.upsert', {
        sequenceId: active.sequenceId,
        markers: toUpsert.map((m) => ({
          ...(m.guid !== undefined ? { guid: m.guid } : {}),
          startTicks: m.startTicks,
          ...(m.endTicks !== undefined ? { endTicks: m.endTicks } : {}),
          name: m.name,
          comments: m.comments,
          colorIndex: m.colorIndex,
        })),
      });
      upsertedCount = created.length;
      created.forEach((mk, idx) => {
        const tagged = extractMarkerNoteId(mk.comments);
        const fallbackNoteId = toUpsert[idx]?.noteId;
        const nid = tagged ?? fallbackNoteId;
        if (nid) {
          guidByNoteId.set(nid, mk.guid);
          lastSyncedAt[nid] = nowIso;
        }
      });
    }

    if (diff.remove.length > 0) {
      await ctx.host.call('marker.remove', {
        sequenceId: active.sequenceId,
        guids: diff.remove,
      });
    }

    const pullMap = new Map(diff.noteUpdates.map((u) => [u.noteId, u]));
    const unlinkSet = new Set(diff.noteUnlinks);
    const existingByNoteId = new Map<string, string>();
    for (const mk of existingMarkers) {
      const tagged = extractMarkerNoteId(mk.comments);
      if (tagged) existingByNoteId.set(tagged, mk.guid);
    }

    const updatedNotes: Note[] = state.notes.map((n) => {
      const pull = pullMap.get(n.id);
      if (pull) {
        lastSyncedAt[n.id] = nowIso;
        const next: Note = {
          ...n,
          tcSec: pull.tcSec,
          text: pull.text,
          markerGuid: pull.markerGuid,
          updatedAt: pull.updatedAt,
        };
        if (pull.endSec !== undefined) next.endSec = pull.endSec;
        else delete next.endSec;
        return next;
      }
      if (unlinkSet.has(n.id)) {
        const next = { ...n };
        delete next.markerGuid;
        delete lastSyncedAt[n.id];
        return next;
      }
      const newGuid = guidByNoteId.get(n.id) ?? existingByNoteId.get(n.id);
      if (newGuid && n.markerGuid !== newGuid) {
        if (!lastSyncedAt[n.id]) lastSyncedAt[n.id] = nowIso;
        return { ...n, markerGuid: newGuid };
      }
      return n;
    });

    state = { ...state, sequenceId: active.sequenceId, notes: updatedNotes };
    notify();
    await persist(active.sequenceId, updatedNotes, active.name);

    const totalChanges = upsertedCount + diff.remove.length + diff.noteUpdates.length;
    ctx.toast.success(ctx.i18n.t('notes.syncMarkers'), `${totalChanges}`);
    return totalChanges;
  };

  const jumpToNote = async (note: Note): Promise<void> => {
    if (note.tcSec === undefined) return;
    const active = await ctx.host.call('sequence.active');
    if (!active) return;
    const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
    const fr = frameRateFromWire(snap.sequence.frameRate);
    await ctx.host.call('sequence.playhead.set', {
      ticks: secondsToTicks(note.tcSec, fr, 'nearest').toString(),
    });
  };

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    load,
    extractFromDraft,
    addNoteAtPlayhead,
    toggleNoteDone,
    deleteNote,
    syncMarkers,
    jumpToNote,
  };
}
