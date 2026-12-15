// spec: FEATURES §12.1 (Notes & NotebookSet model + validation)
import { err, ok, type Result } from '../util/result';

export type MarkerColor =
  | 'green'
  | 'red'
  | 'purple'
  | 'orange'
  | 'yellow'
  | 'white'
  | 'blue'
  | 'cyan';

export const MARKER_COLORS: readonly MarkerColor[] = [
  'green',
  'red',
  'purple',
  'orange',
  'yellow',
  'white',
  'blue',
  'cyan',
] as const;

export const MARKER_COLOR_INDEX: Readonly<Record<MarkerColor, number>> = {
  green: 0,
  red: 1,
  purple: 2,
  orange: 3,
  yellow: 4,
  white: 5,
  blue: 6,
  cyan: 7,
};

export function markerColorFromIndex(index: number): MarkerColor {
  return MARKER_COLORS[index] ?? 'green';
}

export type NoteSource = 'manual' | 'feedback' | 'marker';

export interface Note {
  id: string;
  text: string;
  done: boolean;
  createdAt: string;
  updatedAt: string;
  tcSec?: number;
  endSec?: number;
  markerGuid?: string;
  source: NoteSource;
  author?: string;
}

export interface Notebook {
  id: string;
  name: string;
  color: MarkerColor;
  sequenceId?: string;
  notes: Note[];
}

export interface NotebookSet {
  version: 1;
  projectKey: string;
  documentId?: string;
  notebooks: Notebook[];
  activeId: string;
}

const VALID_COLORS = new Set<string>(MARKER_COLORS);
const VALID_SOURCES = new Set<string>(['manual', 'feedback', 'marker']);

export function createEmptyNotebookSet(
  projectKey: string,
  defaultNotebookId = 'nb_default',
  defaultName = 'General',
): NotebookSet {
  return {
    version: 1,
    projectKey,
    notebooks: [
      {
        id: defaultNotebookId,
        name: defaultName,
        color: 'green',
        notes: [],
      },
    ],
    activeId: defaultNotebookId,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function validateNotebookSet(input: unknown): Result<NotebookSet, string[]> {
  const errors: string[] = [];
  if (!isRecord(input)) return err(['NotebookSet must be an object']);
  if (input['version'] !== 1) errors.push(`Unsupported version: ${String(input['version'])}`);
  if (typeof input['projectKey'] !== 'string' || !input['projectKey'].trim()) {
    errors.push('projectKey must be a non-empty string');
  }
  if (!Array.isArray(input['notebooks'])) errors.push('notebooks must be an array');
  if (typeof input['activeId'] !== 'string') errors.push('activeId must be a string');
  if (errors.length > 0) return err(errors);

  const notebooks: Notebook[] = [];
  const nbIds = new Set<string>();
  for (let i = 0; i < (input['notebooks'] as unknown[]).length; i++) {
    const raw = (input['notebooks'] as unknown[])[i];
    if (!isRecord(raw)) {
      errors.push(`notebooks[${i}] must be an object`);
      continue;
    }
    const id = raw['id'];
    const name = raw['name'];
    const color = raw['color'];
    const rawNotes = raw['notes'];

    if (typeof id !== 'string' || !id.trim()) errors.push(`notebooks[${i}].id invalid`);
    else if (nbIds.has(id)) errors.push(`Duplicate notebook id "${id}"`);
    if (typeof name !== 'string' || !name.trim()) errors.push(`notebooks[${i}].name invalid`);
    if (typeof color !== 'string' || !VALID_COLORS.has(color)) {
      errors.push(`notebooks[${i}].color invalid: ${String(color)}`);
    }
    if (!Array.isArray(rawNotes)) {
      errors.push(`notebooks[${i}].notes must be an array`);
      continue;
    }

    const notes: Note[] = [];
    for (let j = 0; j < rawNotes.length; j++) {
      const rn = rawNotes[j];
      if (
        !isRecord(rn) ||
        typeof rn['id'] !== 'string' ||
        typeof rn['text'] !== 'string' ||
        typeof rn['done'] !== 'boolean' ||
        typeof rn['createdAt'] !== 'string' ||
        typeof rn['updatedAt'] !== 'string' ||
        typeof rn['source'] !== 'string' ||
        !VALID_SOURCES.has(rn['source'])
      ) {
        errors.push(`notebooks[${i}].notes[${j}] is invalid`);
        continue;
      }
      notes.push({
        id: rn['id'],
        text: rn['text'],
        done: rn['done'],
        createdAt: rn['createdAt'],
        updatedAt: rn['updatedAt'],
        source: rn['source'] as NoteSource,
        ...(typeof rn['tcSec'] === 'number' ? { tcSec: rn['tcSec'] } : {}),
        ...(typeof rn['endSec'] === 'number' ? { endSec: rn['endSec'] } : {}),
        ...(typeof rn['markerGuid'] === 'string' ? { markerGuid: rn['markerGuid'] } : {}),
        ...(typeof rn['author'] === 'string' ? { author: rn['author'] } : {}),
      });
    }

    if (typeof id === 'string' && typeof name === 'string' && typeof color === 'string' && VALID_COLORS.has(color)) {
      nbIds.add(id);
      notebooks.push({
        id,
        name,
        color: color as MarkerColor,
        notes,
        ...(typeof raw['sequenceId'] === 'string' ? { sequenceId: raw['sequenceId'] } : {}),
      });
    }
  }

  if (errors.length > 0) return err(errors);

  return ok({
    version: 1,
    projectKey: input['projectKey'] as string,
    ...(typeof input['documentId'] === 'string' ? { documentId: input['documentId'] } : {}),
    notebooks,
    activeId: input['activeId'] as string,
  });
}
