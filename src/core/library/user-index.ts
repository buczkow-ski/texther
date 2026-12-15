// spec: FEATURES §6.1, §6.2
import { err, ok, type Result } from '../util/result';

export type UserLibraryKind = 'mogrt' | 'video' | 'audio' | 'sfx' | 'image' | 'prproj-sequence';

export interface UserFolder {
  id: string;
  name: string;
  parentId: string | null;
  color?: string;
}

export interface UserLibraryItemMeta {
  durationSec?: number;
  width?: number;
  height?: number;
  sizeBytes: number;
  hash?: string;
  prproj?: {
    sequenceName: string;
    sequenceId: string;
  };
}

export interface UserLibraryItem {
  id: string;
  folderId: string | null;
  name: string;
  tags: string[];
  addedAt: string;
  kind: UserLibraryKind;
  path: string;
  copied: boolean;
  meta: UserLibraryItemMeta;
  thumb?: string;
}

export interface UserLibraryIndex {
  version: 1;
  folders: UserFolder[];
  items: UserLibraryItem[];
}

const VIDEO_EXTS = new Set(['mp4', 'mov', 'mxf', 'avi', 'mkv', 'webm', 'm4v']);
const AUDIO_EXTS = new Set(['wav', 'mp3', 'aif', 'aiff', 'm4a', 'flac', 'ogg']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'tif', 'tiff', 'psd', 'svg']);
const VALID_KINDS = new Set<string>(['mogrt', 'video', 'audio', 'sfx', 'image', 'prproj-sequence']);

export function createEmptyUserLibraryIndex(): UserLibraryIndex {
  return { version: 1, folders: [], items: [] };
}

export function extractExtension(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export interface KindDetectOptions {
  folderName?: string;
  folderTags?: readonly string[];
  durationSec?: number;
}

export function detectKindByExtension(
  filePath: string,
  opts: KindDetectOptions = {},
): UserLibraryKind | null {
  const ext = extractExtension(filePath);
  if (!ext) return null;
  if (ext === 'mogrt') return 'mogrt';
  if (ext === 'prproj') return 'prproj-sequence';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (AUDIO_EXTS.has(ext)) {
    const inSfxFolder =
      (opts.folderName !== undefined && /\bsfx\b/i.test(opts.folderName)) ||
      (opts.folderTags !== undefined && opts.folderTags.some((t) => t.trim().toLowerCase() === 'sfx'));
    const isShort = opts.durationSec !== undefined && opts.durationSec > 0 && opts.durationSec < 10;
    return inSfxFolder || isShort ? 'sfx' : 'audio';
  }
  return null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function validateUserLibraryIndex(input: unknown): Result<UserLibraryIndex, string[]> {
  const errors: string[] = [];
  if (!isRecord(input)) return err(['UserLibraryIndex must be an object']);
  if (input['version'] !== 1) errors.push(`Unsupported version: ${String(input['version'])}`);
  if (!Array.isArray(input['folders'])) errors.push('folders must be an array');
  if (!Array.isArray(input['items'])) errors.push('items must be an array');
  if (errors.length > 0) return err(errors);

  const folders: UserFolder[] = [];
  const folderIds = new Set<string>();
  for (let i = 0; i < (input['folders'] as unknown[]).length; i++) {
    const raw = (input['folders'] as unknown[])[i];
    if (!isRecord(raw)) {
      errors.push(`folders[${i}] must be an object`);
      continue;
    }
    const id = raw['id'];
    const name = raw['name'];
    const parentId = raw['parentId'];
    if (typeof id !== 'string' || !id.trim()) errors.push(`folders[${i}].id must be non-empty string`);
    else if (folderIds.has(id)) errors.push(`Duplicate folder id: ${id}`);
    if (typeof name !== 'string' || !name.trim()) errors.push(`folders[${i}].name must be non-empty string`);
    if (parentId !== null && typeof parentId !== 'string') {
      errors.push(`folders[${i}].parentId must be string or null`);
    }
    if (raw['color'] !== undefined && typeof raw['color'] !== 'string') {
      errors.push(`folders[${i}].color must be string`);
    }
    if (typeof id === 'string' && typeof name === 'string' && (parentId === null || typeof parentId === 'string')) {
      folderIds.add(id);
      folders.push({
        id,
        name,
        parentId,
        ...(typeof raw['color'] === 'string' ? { color: raw['color'] } : {}),
      });
    }
  }

  for (const f of folders) {
    if (f.parentId !== null && !folderIds.has(f.parentId)) {
      errors.push(`Folder "${f.id}" references missing parentId "${f.parentId}"`);
    }
  }

  const items: UserLibraryItem[] = [];
  const itemIds = new Set<string>();
  for (let i = 0; i < (input['items'] as unknown[]).length; i++) {
    const raw = (input['items'] as unknown[])[i];
    if (!isRecord(raw)) {
      errors.push(`items[${i}] must be an object`);
      continue;
    }
    const id = raw['id'];
    const folderId = raw['folderId'];
    const name = raw['name'];
    const tags = raw['tags'];
    const addedAt = raw['addedAt'];
    const kind = raw['kind'];
    const path = raw['path'];
    const copied = raw['copied'];
    const meta = raw['meta'];

    if (typeof id !== 'string' || !id.trim()) errors.push(`items[${i}].id must be non-empty string`);
    else if (itemIds.has(id)) errors.push(`Duplicate item id: ${id}`);
    if (folderId !== null && typeof folderId !== 'string') {
      errors.push(`items[${i}].folderId must be string or null`);
    } else if (typeof folderId === 'string' && !folderIds.has(folderId)) {
      errors.push(`items[${i}].folderId "${folderId}" does not exist`);
    }
    if (typeof name !== 'string' || !name.trim()) errors.push(`items[${i}].name must be non-empty string`);
    if (!Array.isArray(tags) || !tags.every((t) => typeof t === 'string')) {
      errors.push(`items[${i}].tags must be string[]`);
    }
    if (typeof addedAt !== 'string') errors.push(`items[${i}].addedAt must be string`);
    if (typeof kind !== 'string' || !VALID_KINDS.has(kind)) {
      errors.push(`items[${i}].kind is invalid: ${String(kind)}`);
    }
    if (typeof path !== 'string' || !path.trim()) errors.push(`items[${i}].path must be non-empty string`);
    if (typeof copied !== 'boolean') errors.push(`items[${i}].copied must be boolean`);
    if (!isRecord(meta) || typeof meta['sizeBytes'] !== 'number' || meta['sizeBytes'] < 0) {
      errors.push(`items[${i}].meta.sizeBytes must be a non-negative number`);
    }

    if (errors.length === 0 && typeof id === 'string') {
      itemIds.add(id);
      const m = meta as Record<string, unknown>;
      const parsedMeta: UserLibraryItemMeta = {
        sizeBytes: m['sizeBytes'] as number,
        ...(typeof m['durationSec'] === 'number' ? { durationSec: m['durationSec'] } : {}),
        ...(typeof m['width'] === 'number' ? { width: m['width'] } : {}),
        ...(typeof m['height'] === 'number' ? { height: m['height'] } : {}),
        ...(typeof m['hash'] === 'string' ? { hash: m['hash'] } : {}),
        ...(isRecord(m['prproj']) &&
        typeof m['prproj']['sequenceName'] === 'string' &&
        typeof m['prproj']['sequenceId'] === 'string'
          ? {
              prproj: {
                sequenceName: m['prproj']['sequenceName'],
                sequenceId: m['prproj']['sequenceId'],
              },
            }
          : {}),
      };
      items.push({
        id,
        folderId: folderId as string | null,
        name: name as string,
        tags: [...(tags as string[])],
        addedAt: addedAt as string,
        kind: kind as UserLibraryKind,
        path: path as string,
        copied: copied as boolean,
        meta: parsedMeta,
        ...(typeof raw['thumb'] === 'string' ? { thumb: raw['thumb'] } : {}),
      });
    }
  }

  if (errors.length > 0) return err(errors);
  return ok({ version: 1, folders, items });
}

function isDescendantFolder(
  folders: readonly UserFolder[],
  potentialAncestorId: string,
  targetId: string,
): boolean {
  let curr: string | null = targetId;
  const visited = new Set<string>();
  while (curr !== null) {
    if (curr === potentialAncestorId) return true;
    if (visited.has(curr)) return false;
    visited.add(curr);
    const f = folders.find((x) => x.id === curr);
    curr = f ? f.parentId : null;
  }
  return false;
}

export function addUserFolder(
  index: UserLibraryIndex,
  folder: UserFolder,
): Result<UserLibraryIndex, string> {
  if (!folder.id.trim() || !folder.name.trim()) {
    return err('Folder id and name must be non-empty');
  }
  if (index.folders.some((f) => f.id === folder.id)) {
    return err(`Folder "${folder.id}" already exists`);
  }
  if (folder.parentId !== null && !index.folders.some((f) => f.id === folder.parentId)) {
    return err(`Parent folder "${folder.parentId}" does not exist`);
  }
  return ok({
    ...index,
    folders: [...index.folders, { ...folder }],
  });
}

export function renameUserFolder(
  index: UserLibraryIndex,
  folderId: string,
  name: string,
): Result<UserLibraryIndex, string> {
  const trimmed = name.trim();
  if (!trimmed) return err('Folder name must be non-empty');
  if (!index.folders.some((f) => f.id === folderId)) {
    return err(`Folder "${folderId}" not found`);
  }
  return ok({
    ...index,
    folders: index.folders.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f)),
  });
}

export function setUserFolderColor(
  index: UserLibraryIndex,
  folderId: string,
  color: string | undefined,
): Result<UserLibraryIndex, string> {
  if (!index.folders.some((f) => f.id === folderId)) {
    return err(`Folder "${folderId}" not found`);
  }
  return ok({
    ...index,
    folders: index.folders.map((f) => {
      if (f.id !== folderId) return f;
      const next: UserFolder = { id: f.id, name: f.name, parentId: f.parentId };
      if (color !== undefined) next.color = color;
      return next;
    }),
  });
}

export function moveUserFolder(
  index: UserLibraryIndex,
  folderId: string,
  newParentId: string | null,
): Result<UserLibraryIndex, string> {
  if (!index.folders.some((f) => f.id === folderId)) {
    return err(`Folder "${folderId}" not found`);
  }
  if (newParentId !== null) {
    if (!index.folders.some((f) => f.id === newParentId)) {
      return err(`Target parent folder "${newParentId}" not found`);
    }
    if (isDescendantFolder(index.folders, folderId, newParentId)) {
      return err('Cannot move a folder into itself or its descendant');
    }
  }
  return ok({
    ...index,
    folders: index.folders.map((f) => (f.id === folderId ? { ...f, parentId: newParentId } : f)),
  });
}

export function deleteUserFolder(
  index: UserLibraryIndex,
  folderId: string,
  opts: { deleteSubtree?: boolean } = {},
): Result<{ index: UserLibraryIndex; removedItems: UserLibraryItem[] }, string> {
  const target = index.folders.find((f) => f.id === folderId);
  if (!target) return err(`Folder "${folderId}" not found`);

  if (opts.deleteSubtree) {
    const toRemove = new Set<string>([folderId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of index.folders) {
        if (f.parentId !== null && toRemove.has(f.parentId) && !toRemove.has(f.id)) {
          toRemove.add(f.id);
          changed = true;
        }
      }
    }
    const removedItems = index.items.filter((it) => it.folderId !== null && toRemove.has(it.folderId));
    return ok({
      index: {
        version: 1,
        folders: index.folders.filter((f) => !toRemove.has(f.id)),
        items: index.items.filter((it) => it.folderId === null || !toRemove.has(it.folderId)),
      },
      removedItems,
    });
  }

  return ok({
    index: {
      version: 1,
      folders: index.folders
        .filter((f) => f.id !== folderId)
        .map((f) => (f.parentId === folderId ? { ...f, parentId: target.parentId } : f)),
      items: index.items.map((it) =>
        it.folderId === folderId ? { ...it, folderId: target.parentId } : it,
      ),
    },
    removedItems: [],
  });
}

export function addUserItem(
  index: UserLibraryIndex,
  item: UserLibraryItem,
): Result<UserLibraryIndex, string> {
  if (!item.id.trim() || !item.name.trim() || !item.path.trim()) {
    return err('Item id, name, and path must be non-empty');
  }
  if (index.items.some((it) => it.id === item.id)) {
    return err(`Item "${item.id}" already exists`);
  }
  if (item.folderId !== null && !index.folders.some((f) => f.id === item.folderId)) {
    return err(`Folder "${item.folderId}" does not exist`);
  }
  return ok({
    ...index,
    items: [...index.items, { ...item, tags: [...item.tags], meta: { ...item.meta } }],
  });
}

export function renameUserItem(
  index: UserLibraryIndex,
  itemId: string,
  name: string,
): Result<UserLibraryIndex, string> {
  const trimmed = name.trim();
  if (!trimmed) return err('Item name must be non-empty');
  if (!index.items.some((it) => it.id === itemId)) {
    return err(`Item "${itemId}" not found`);
  }
  return ok({
    ...index,
    items: index.items.map((it) => (it.id === itemId ? { ...it, name: trimmed } : it)),
  });
}

export function moveUserItem(
  index: UserLibraryIndex,
  itemId: string,
  folderId: string | null,
): Result<UserLibraryIndex, string> {
  if (!index.items.some((it) => it.id === itemId)) {
    return err(`Item "${itemId}" not found`);
  }
  if (folderId !== null && !index.folders.some((f) => f.id === folderId)) {
    return err(`Folder "${folderId}" not found`);
  }
  return ok({
    ...index,
    items: index.items.map((it) => (it.id === itemId ? { ...it, folderId } : it)),
  });
}

export function updateUserItemTags(
  index: UserLibraryIndex,
  itemId: string,
  tags: readonly string[],
): Result<UserLibraryIndex, string> {
  if (!index.items.some((it) => it.id === itemId)) {
    return err(`Item "${itemId}" not found`);
  }
  const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  return ok({
    ...index,
    items: index.items.map((it) => (it.id === itemId ? { ...it, tags: clean } : it)),
  });
}

export function relinkUserItem(
  index: UserLibraryIndex,
  itemId: string,
  newPath: string,
  copied?: boolean,
): Result<UserLibraryIndex, string> {
  const trimmed = newPath.trim();
  if (!trimmed) return err('New path must be non-empty');
  if (!index.items.some((it) => it.id === itemId)) {
    return err(`Item "${itemId}" not found`);
  }
  return ok({
    ...index,
    items: index.items.map((it) =>
      it.id === itemId
        ? { ...it, path: trimmed, ...(copied !== undefined ? { copied } : {}) }
        : it,
    ),
  });
}

export function deleteUserItem(
  index: UserLibraryIndex,
  itemId: string,
): Result<{ index: UserLibraryIndex; removed: UserLibraryItem }, string> {
  const found = index.items.find((it) => it.id === itemId);
  if (!found) return err(`Item "${itemId}" not found`);
  return ok({
    index: {
      ...index,
      items: index.items.filter((it) => it.id !== itemId),
    },
    removed: found,
  });
}

export interface TimelineProjectItemRef {
  nodeId: string;
  mediaPath: string | null;
}

export interface TimelineUsageEntry {
  sequenceId: string;
  count: number;
}

function normalizePathForMatch(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
}

/**
 * Computes ON TIMELINE badge counts per UserLibraryItem id for the active sequence.
 * Matches user items against project items by normalized media path, then aggregates
 * counts from `project.itemUsage` for `activeSequenceId`.
 */
export function computeOnTimelineMap(
  items: readonly UserLibraryItem[],
  projectItems: readonly TimelineProjectItemRef[],
  usageByNodeId: Readonly<Record<string, readonly TimelineUsageEntry[]>>,
  activeSequenceId: string,
): Record<string, number> {
  const pathToCount = new Map<string, number>();

  for (const pi of projectItems) {
    if (!pi.mediaPath) continue;
    const usages = usageByNodeId[pi.nodeId];
    if (!usages) continue;
    let total = 0;
    for (const u of usages) {
      if (u.sequenceId === activeSequenceId && u.count > 0) {
        total += u.count;
      }
    }
    if (total > 0) {
      const key = normalizePathForMatch(pi.mediaPath);
      pathToCount.set(key, (pathToCount.get(key) ?? 0) + total);
    }
  }

  const result: Record<string, number> = {};
  for (const item of items) {
    const count = pathToCount.get(normalizePathForMatch(item.path)) ?? 0;
    if (count > 0) {
      result[item.id] = count;
    }
  }
  return result;
}
