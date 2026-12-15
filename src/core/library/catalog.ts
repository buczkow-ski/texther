// spec: FEATURES §5.1, §5.2
import { err, ok, type Result } from '../util/result';

export type LibraryCategoryId =
  | 'transitions'
  | 'text'
  | 'basic'
  | 'message'
  | 'social-media'
  | 'timer'
  | 'counter'
  | 'highlight'
  | 'video-effects'
  | 'liquid-glass'
  | 'camera-3d'
  | 'logo-3d'
  | 'sfx';

export type LibraryItemKind = 'mogrt' | 'transition-mogrt' | 'preset' | 'media' | 'sfx';
export type LibraryAspect = '16:9' | '9:16' | '1:1' | '4:5' | 'any';

export interface LibrarySubcategory {
  id: string;
  name: string;
}

export interface LibraryCategory {
  id: LibraryCategoryId;
  name: string;
  subcategories?: LibrarySubcategory[];
}

export interface LibraryItemPreview {
  poster: string;
  video?: string;
  animationCss?: string;
}

export interface LibraryItemMeta {
  presetKind?: string;
  direction?: string;
  peakOffsetSec?: number;
  waveformPeaks?: number[];
  width?: number;
  height?: number;
}

export interface LibraryItemEditable {
  textParams: string[];
  colorParams: string[];
  fontParams: string[];
}

export interface LibraryItem {
  id: string;
  category: LibraryCategoryId;
  subcategory?: string;
  name: string;
  tags: string[];
  kind: LibraryItemKind;
  file: string;
  preview: LibraryItemPreview;
  aspect: LibraryAspect;
  durationSec: number;
  editable?: LibraryItemEditable;
  meta?: LibraryItemMeta;
}

export interface LibraryCatalog {
  version: 1;
  categories: LibraryCategory[];
  items: LibraryItem[];
}

export const LIBRARY_CATEGORIES: readonly LibraryCategory[] = [
  { id: 'transitions', name: 'Transitions' },
  { id: 'text', name: 'Text' },
  { id: 'basic', name: 'Basic' },
  { id: 'message', name: 'Message' },
  { id: 'social-media', name: 'Social Media' },
  { id: 'timer', name: 'Timer' },
  { id: 'counter', name: 'Counter' },
  { id: 'highlight', name: 'Highlight' },
  { id: 'video-effects', name: 'Video Effects' },
  { id: 'liquid-glass', name: 'Liquid Glass' },
  { id: 'camera-3d', name: 'Camera 3D' },
  { id: 'logo-3d', name: 'Logo 3D' },
  { id: 'sfx', name: 'SFX' },
] as const;

const VALID_CATEGORY_IDS = new Set<string>(LIBRARY_CATEGORIES.map((c) => c.id));
const VALID_KINDS = new Set<string>(['mogrt', 'transition-mogrt', 'preset', 'media', 'sfx']);
const VALID_ASPECTS = new Set<string>(['16:9', '9:16', '1:1', '4:5', 'any']);

export function createEmptyLibraryCatalog(): LibraryCatalog {
  return {
    version: 1,
    categories: LIBRARY_CATEGORIES.map((c) => ({ id: c.id, name: c.name })),
    items: [],
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

export function validateLibraryCatalog(input: unknown): Result<LibraryCatalog, string[]> {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return err(['Catalog must be a JSON object']);
  }

  if (input['version'] !== 1) {
    errors.push(`Unsupported catalog version: ${String(input['version'])}`);
  }

  if (!Array.isArray(input['categories'])) {
    errors.push('Catalog.categories must be an array');
  }
  if (!Array.isArray(input['items'])) {
    errors.push('Catalog.items must be an array');
  }
  if (errors.length > 0) {
    return err(errors);
  }

  const categories: LibraryCategory[] = [];
  const seenCategories = new Set<string>();
  for (let i = 0; i < (input['categories'] as unknown[]).length; i++) {
    const raw = (input['categories'] as unknown[])[i];
    if (!isRecord(raw)) {
      errors.push(`categories[${i}] must be an object`);
      continue;
    }
    const id = raw['id'];
    const name = raw['name'];
    if (typeof id !== 'string' || !VALID_CATEGORY_IDS.has(id)) {
      errors.push(`categories[${i}].id is invalid: ${String(id)}`);
      continue;
    }
    if (seenCategories.has(id)) {
      errors.push(`Duplicate category id: ${id}`);
      continue;
    }
    if (typeof name !== 'string' || name.trim().length === 0) {
      errors.push(`categories[${i}].name must be a non-empty string`);
      continue;
    }
    seenCategories.add(id);
    const cat: LibraryCategory = { id: id as LibraryCategoryId, name };
    if (raw['subcategories'] !== undefined) {
      if (!Array.isArray(raw['subcategories'])) {
        errors.push(`categories[${i}].subcategories must be an array`);
      } else {
        const subs: LibrarySubcategory[] = [];
        for (let j = 0; j < raw['subcategories'].length; j++) {
          const sub = raw['subcategories'][j];
          if (!isRecord(sub) || typeof sub['id'] !== 'string' || typeof sub['name'] !== 'string') {
            errors.push(`categories[${i}].subcategories[${j}] must have string id and name`);
          } else {
            subs.push({ id: sub['id'], name: sub['name'] });
          }
        }
        cat.subcategories = subs;
      }
    }
    categories.push(cat);
  }

  const items: LibraryItem[] = [];
  const seenItems = new Set<string>();
  for (let i = 0; i < (input['items'] as unknown[]).length; i++) {
    const raw = (input['items'] as unknown[])[i];
    if (!isRecord(raw)) {
      errors.push(`items[${i}] must be an object`);
      continue;
    }
    const id = raw['id'];
    const category = raw['category'];
    const name = raw['name'];
    const tags = raw['tags'];
    const kind = raw['kind'];
    const file = raw['file'];
    const preview = raw['preview'];
    const aspect = raw['aspect'];
    const durationSec = raw['durationSec'];

    if (typeof id !== 'string' || id.trim().length === 0) {
      errors.push(`items[${i}].id must be a non-empty string`);
    } else if (seenItems.has(id)) {
      errors.push(`Duplicate item id: ${id}`);
    }
    if (typeof category !== 'string' || !VALID_CATEGORY_IDS.has(category)) {
      errors.push(`items[${i}].category is invalid: ${String(category)}`);
    }
    if (typeof name !== 'string' || name.trim().length === 0) {
      errors.push(`items[${i}].name must be a non-empty string`);
    }
    if (!isStringArray(tags)) {
      errors.push(`items[${i}].tags must be a string array`);
    }
    if (typeof kind !== 'string' || !VALID_KINDS.has(kind)) {
      errors.push(`items[${i}].kind is invalid: ${String(kind)}`);
    }
    if (typeof file !== 'string' || file.trim().length === 0) {
      errors.push(`items[${i}].file must be a non-empty string`);
    }
    if (!isRecord(preview) || typeof preview['poster'] !== 'string') {
      errors.push(`items[${i}].preview.poster must be a string`);
    } else if (preview['video'] !== undefined && typeof preview['video'] !== 'string') {
      errors.push(`items[${i}].preview.video must be a string when present`);
    } else if (preview.animationCss !== undefined && typeof preview.animationCss !== 'string') {
      errors.push(`items[${i}].preview.animationCss must be a string`);
    }
    const meta = raw.meta;
    if (meta !== undefined) {
      if (!isRecord(meta)) {
        errors.push(`items[${i}].meta must be an object`);
      } else {
        for (const key of ['presetKind', 'direction']) {
          if (meta[key] !== undefined && typeof meta[key] !== 'string')
            errors.push(`items[${i}].meta.${key} must be a string`);
        }
        for (const key of ['width', 'height']) {
          const value = meta[key];
          if (value !== undefined && !(typeof value === 'number' && Number.isInteger(value) && value > 0))
            errors.push(`items[${i}].meta.${key} must be a positive integer`);
        }
        const offset = meta.peakOffsetSec;
        if (offset !== undefined && !(typeof offset === 'number' && Number.isFinite(offset) && offset >= 0))
          errors.push(`items[${i}].meta.peakOffsetSec must be non-negative and finite`);
        const peaks = meta.waveformPeaks;
        if (peaks !== undefined && !(Array.isArray(peaks) && peaks.every(Number.isFinite)))
          errors.push(`items[${i}].meta.waveformPeaks must contain finite numbers`);
      }
    }
    if (typeof aspect !== 'string' || !VALID_ASPECTS.has(aspect)) {
      errors.push(`items[${i}].aspect is invalid: ${String(aspect)}`);
    }
    if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
      errors.push(`items[${i}].durationSec must be a positive finite number`);
    }

    let editable: LibraryItemEditable | undefined;
    if (raw['editable'] !== undefined) {
      const ed = raw['editable'];
      if (
        !isRecord(ed) ||
        !isStringArray(ed['textParams']) ||
        !isStringArray(ed['colorParams']) ||
        !isStringArray(ed['fontParams'])
      ) {
        errors.push(`items[${i}].editable must contain string[] textParams, colorParams, fontParams`);
      } else {
        editable = {
          textParams: [...ed['textParams']],
          colorParams: [...ed['colorParams']],
          fontParams: [...ed['fontParams']],
        };
      }
    }

    if (raw['subcategory'] !== undefined && typeof raw['subcategory'] !== 'string') {
      errors.push(`items[${i}].subcategory must be a string`);
    }

    if (errors.length === 0 && typeof id === 'string') {
      seenItems.add(id);
      const prevObj = preview as Record<string, unknown>;
      const itemPreview: LibraryItemPreview = {
        poster: prevObj['poster'] as string,
        ...(typeof prevObj['video'] === 'string' ? { video: prevObj['video'] } : {}),
        ...(typeof prevObj.animationCss === 'string' ? { animationCss: prevObj.animationCss } : {}),
      };
      items.push({
        id,
        category: category as LibraryCategoryId,
        ...(typeof raw['subcategory'] === 'string' ? { subcategory: raw['subcategory'] } : {}),
        name: name as string,
        tags: [...(tags as string[])],
        kind: kind as LibraryItemKind,
        file: file as string,
        preview: itemPreview,
        aspect: aspect as LibraryAspect,
        durationSec: durationSec as number,
        ...(editable ? { editable } : {}),
        ...(isRecord(meta) ? { meta: { ...meta } } : {}),
      });
    }
  }

  if (errors.length > 0) {
    return err(errors);
  }

  return ok({ version: 1, categories, items });
}

export interface LibraryFilterOptions {
  category?: LibraryCategoryId | 'all' | 'favorites';
  subcategory?: string;
  aspect?: LibraryAspect | 'all';
  kind?: LibraryItemKind | 'all';
  query?: string;
  favoriteIds?: ReadonlySet<string>;
}

function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase();
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true;
  let j = 0;
  for (let i = 0; i < haystack.length && j < needle.length; i++) {
    if (haystack[i] === needle[j]) j += 1;
  }
  return j === needle.length;
}

export function filterLibraryItems(catalog: LibraryCatalog, opts: LibraryFilterOptions = {}): LibraryItem[] {
  const q = opts.query ? normalizeText(opts.query.trim()) : '';

  return catalog.items.filter((item) => {
    if (opts.category === 'favorites') {
      if (!opts.favoriteIds || !opts.favoriteIds.has(item.id)) return false;
    } else if (opts.category && opts.category !== 'all') {
      if (item.category !== opts.category) return false;
    }

    if (opts.subcategory && item.subcategory !== opts.subcategory) {
      return false;
    }

    if (opts.aspect && opts.aspect !== 'all') {
      if (item.aspect !== opts.aspect && item.aspect !== 'any') return false;
    }

    if (opts.kind && opts.kind !== 'all') {
      if (item.kind !== opts.kind) return false;
    }

    if (q) {
      const nameNorm = normalizeText(item.name);
      if (nameNorm.includes(q) || isSubsequence(q, nameNorm)) return true;
      for (const tag of item.tags) {
        const tagNorm = normalizeText(tag);
        if (tagNorm.includes(q) || isSubsequence(q, tagNorm)) return true;
      }
      return false;
    }

    return true;
  });
}

export interface LibraryTrackInterval {
  startSec: number;
  endSec: number;
}

export interface LibraryTrackState {
  index: number;
  locked: boolean;
  clips: readonly LibraryTrackInterval[];
}

export interface LibraryInsertPlan {
  startSec: number;
  endSec: number;
  trackIndex: number;
  needsNewTrack: boolean;
  centeredOnEdit: boolean;
}

/**
 * Pure insert placement rules per FEATURES §5.2:
 * - Standard MOGRT / media: at playhead on lowest free unlocked video track (or new track).
 * - Transition MOGRT: centred on edit point nearest playhead (within 1 s) on selected clip's track
 *   or topmost occupied track at playhead, placed on the track above it.
 */
export function planLibraryInsert(
  item: Pick<LibraryItem, 'kind' | 'durationSec'>,
  ctx: {
    playheadSec: number;
    videoTracks: readonly LibraryTrackState[];
    selectedTrackIndex?: number;
    maxEditSnapSec?: number;
  },
): LibraryInsertPlan {
  const duration = Math.max(0.04, item.durationSec);
  const maxSnap = ctx.maxEditSnapSec ?? 1.0;

  if (item.kind === 'transition-mogrt') {
    let baseTrackIndex = ctx.selectedTrackIndex;
    if (baseTrackIndex === undefined) {
      for (let i = ctx.videoTracks.length - 1; i >= 0; i--) {
        const tr = ctx.videoTracks[i];
        if (!tr) continue;
        const occupied = tr.clips.some(
          (c) => ctx.playheadSec >= c.startSec - maxSnap && ctx.playheadSec <= c.endSec + maxSnap,
        );
        if (occupied) {
          baseTrackIndex = tr.index;
          break;
        }
      }
    }
    const resolvedBase = baseTrackIndex ?? 0;
    const baseTrack = ctx.videoTracks.find((t) => t.index === resolvedBase);

    let bestEdit: number | null = null;
    let bestDist = maxSnap + 1e-9;
    if (baseTrack) {
      for (const clip of baseTrack.clips) {
        for (const edge of [clip.startSec, clip.endSec]) {
          const d = Math.abs(edge - ctx.playheadSec);
          if (d <= maxSnap && d < bestDist) {
            bestDist = d;
            bestEdit = edge;
          }
        }
      }
    }

    const center = bestEdit ?? ctx.playheadSec;
    const startSec = Math.max(0, center - duration / 2);
    const endSec = startSec + duration;
    const targetTrack = resolvedBase + 1;
    const existingTarget = ctx.videoTracks.find((t) => t.index === targetTrack);
    return {
      startSec,
      endSec,
      trackIndex: targetTrack,
      needsNewTrack: !existingTarget,
      centeredOnEdit: bestEdit !== null,
    };
  }

  const startSec = Math.max(0, ctx.playheadSec);
  const endSec = startSec + duration;
  const sortedTracks = [...ctx.videoTracks].sort((a, b) => a.index - b.index);
  for (const tr of sortedTracks) {
    if (tr.locked) continue;
    const overlaps = tr.clips.some((c) => c.startSec < endSec && c.endSec > startSec);
    if (!overlaps) {
      return {
        startSec,
        endSec,
        trackIndex: tr.index,
        needsNewTrack: false,
        centeredOnEdit: false,
      };
    }
  }

  const nextIndex = sortedTracks.length > 0 ? (sortedTracks[sortedTracks.length - 1]?.index ?? -1) + 1 : 0;
  return {
    startSec,
    endSec,
    trackIndex: nextIndex,
    needsNewTrack: true,
    centeredOnEdit: false,
  };
}
