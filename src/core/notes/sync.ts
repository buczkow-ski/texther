// spec: FEATURES §12.2 (Two-way sequence marker sync diff)
import { formatTicks, secondsToTicks, ticksToSeconds } from '../time/ticks';
import {
  MARKER_COLOR_INDEX,
  markerColorFromIndex,
  type MarkerColor,
  type Note,
} from './model';

export interface SyncMarkerInfo {
  guid: string;
  startTicks: string;
  endTicks: string;
  name: string;
  comments: string;
  colorIndex: number;
}

export interface SyncMarkerWrite {
  guid?: string;
  startTicks: string;
  endTicks?: string;
  name: string;
  comments: string;
  colorIndex: number;
  noteId: string;
}

export interface NotePullUpdate {
  noteId: string;
  markerGuid: string;
  tcSec: number;
  endSec?: number;
  text: string;
  updatedAt: string;
}

export interface MarkerImportCandidate {
  guid: string;
  tcSec: number;
  endSec?: number;
  text: string;
  color: MarkerColor;
}

export interface MarkerSyncDiff {
  /** New Premiere markers to create from notes. */
  create: SyncMarkerWrite[];
  /** Existing Premiere markers to update from newer notes. */
  update: SyncMarkerWrite[];
  /** Tagged Premiere marker GUIDs to remove because their note was deleted. */
  remove: string[];
  /** Notes updated from Premiere markers edited/moved by the user. */
  noteUpdates: NotePullUpdate[];
  /** Note IDs whose Premiere marker was deleted (unlink or delete per option). */
  noteUnlinks: string[];
  /** Untagged Premiere markers offered to import as notes. */
  importCandidates: MarkerImportCandidate[];
}

export interface DiffMarkersOptions {
  notebookColor: MarkerColor;
  nowIso: string;
  /** Map of noteId -> ISO timestamp when that note was last pushed/synced to Premiere. */
  lastSyncedAt?: Readonly<Record<string, string>>;
  /** Tolerance in seconds for comparing marker vs note timestamps (default 0.02 s). */
  timeEpsilonSec?: number;
}

const TAG_RE = /\[texther:([^\]]+)\]/;

export function formatMarkerTag(noteId: string): string {
  return `[texther:${noteId}]`;
}

export function extractMarkerNoteId(comments: string): string | null {
  const m = comments.match(TAG_RE);
  return m && m[1] ? m[1].trim() : null;
}

export function stripMarkerTag(comments: string): string {
  return comments.replace(/\r?\n?\[texther:[^\]]+\]/g, '').trim();
}

export function buildMarkerPayloadForNote(
  note: Note,
  color: MarkerColor,
  existingGuid?: string,
): SyncMarkerWrite {
  const startSec = note.tcSec ?? 0;
  const endSec = note.endSec !== undefined && note.endSec >= startSec ? note.endSec : startSec;
  const firstLine = note.text.split(/\r?\n/)[0] ?? note.text;
  const name = firstLine.slice(0, 60);
  const comments = `${note.text}\n${formatMarkerTag(note.id)}`;
  return {
    ...(existingGuid !== undefined ? { guid: existingGuid } : {}),
    startTicks: formatTicks(secondsToTicks(startSec)),
    endTicks: formatTicks(secondsToTicks(endSec)),
    name,
    comments,
    colorIndex: MARKER_COLOR_INDEX[color],
    noteId: note.id,
  };
}

/**
 * Computes two-way diff between Texther notes and Premiere sequence markers (FEATURES §12.2):
 * - Tagged markers `[texther:<noteId>]` link 1:1 with notes.
 * - Notes with `tcSec` and no marker yet -> `create`.
 * - Notes that previously had a `markerGuid` which disappeared from Premiere -> `noteUnlinks`.
 * - Orphaned tagged markers whose note no longer exists -> `remove`.
 * - Divergent linked pair: if note was updated after `lastSyncedAt[note.id]`, push (`update`);
 *   otherwise pull marker changes into `noteUpdates` (pull change counts as `nowIso`).
 * - Untagged markers -> `importCandidates`.
 */
export function diffMarkers(
  notes: readonly Note[],
  markers: readonly SyncMarkerInfo[],
  opts: DiffMarkersOptions,
): MarkerSyncDiff {
  const eps = opts.timeEpsilonSec ?? 0.02;
  const create: SyncMarkerWrite[] = [];
  const update: SyncMarkerWrite[] = [];
  const remove: string[] = [];
  const noteUpdates: NotePullUpdate[] = [];
  const noteUnlinks: string[] = [];
  const importCandidates: MarkerImportCandidate[] = [];

  const noteById = new Map<string, Note>(notes.map((n) => [n.id, n]));
  const markerByNoteId = new Map<string, SyncMarkerInfo>();
  const markerByGuid = new Map<string, SyncMarkerInfo>();

  for (const mk of markers) {
    markerByGuid.set(mk.guid, mk);
    const taggedId = extractMarkerNoteId(mk.comments);
    if (taggedId) {
      markerByNoteId.set(taggedId, mk);
      if (!noteById.has(taggedId)) {
        remove.push(mk.guid);
      }
    } else {
      const startSec = ticksToSeconds(mk.startTicks);
      const endSec = ticksToSeconds(mk.endTicks);
      const text = mk.comments.trim() || mk.name.trim();
      importCandidates.push({
        guid: mk.guid,
        tcSec: Math.round(startSec * 1000) / 1000,
        ...(endSec > startSec + eps ? { endSec: Math.round(endSec * 1000) / 1000 } : {}),
        text,
        color: markerColorFromIndex(mk.colorIndex),
      });
    }
  }

  for (const note of notes) {
    if (note.tcSec === undefined) continue;

    const linkedMarker =
      markerByNoteId.get(note.id) ??
      (note.markerGuid ? markerByGuid.get(note.markerGuid) : undefined);

    if (!linkedMarker) {
      if (note.markerGuid) {
        // Marker was previously synced and deleted in Premiere
        noteUnlinks.push(note.id);
      } else {
        create.push(buildMarkerPayloadForNote(note, opts.notebookColor));
      }
      continue;
    }

    const mkStartSec = ticksToSeconds(linkedMarker.startTicks);
    const mkEndSec = ticksToSeconds(linkedMarker.endTicks);
    const mkText = stripMarkerTag(linkedMarker.comments) || linkedMarker.name.trim();
    const noteEndSec = note.endSec ?? note.tcSec;

    const timeChanged =
      Math.abs(mkStartSec - note.tcSec) > eps || Math.abs(mkEndSec - noteEndSec) > eps;
    const textChanged = mkText !== note.text.trim();
    const colorChanged = linkedMarker.colorIndex !== MARKER_COLOR_INDEX[opts.notebookColor];

    if (!timeChanged && !textChanged && !colorChanged) {
      continue;
    }

    const syncedAt = opts.lastSyncedAt?.[note.id];
    const noteModifiedSinceSync =
      syncedAt !== undefined && Date.parse(note.updatedAt) > Date.parse(syncedAt);

    if (noteModifiedSinceSync || (!timeChanged && !textChanged && colorChanged)) {
      update.push(buildMarkerPayloadForNote(note, opts.notebookColor, linkedMarker.guid));
    } else {
      noteUpdates.push({
        noteId: note.id,
        markerGuid: linkedMarker.guid,
        tcSec: Math.round(mkStartSec * 1000) / 1000,
        ...(mkEndSec > mkStartSec + eps ? { endSec: Math.round(mkEndSec * 1000) / 1000 } : {}),
        text: mkText,
        updatedAt: opts.nowIso,
      });
    }
  }

  return {
    create,
    update,
    remove,
    noteUpdates,
    noteUnlinks,
    importCandidates,
  };
}
