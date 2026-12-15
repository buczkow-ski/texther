// spec: FEATURES §3.4, §5, §6, PLAN Phase 7
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  LIBRARY_CATEGORIES,
  createEmptyLibraryCatalog,
  filterLibraryItems,
  planLibraryInsert,
  validateLibraryCatalog,
  type LibraryCatalog,
} from '../../../src/core/library/catalog';
import { inspectMogrt, validateCaptionMogrt } from '../../../src/core/library/mogrt-inspect';
import { listPrprojSequences } from '../../../src/core/library/prproj';
import {
  addUserFolder,
  addUserItem,
  computeOnTimelineMap,
  createEmptyUserLibraryIndex,
  deleteUserFolder,
  deleteUserItem,
  detectKindByExtension,
  moveUserFolder,
  moveUserItem,
  relinkUserItem,
  renameUserFolder,
  renameUserItem,
  setUserFolderColor,
  updateUserItemTags,
  validateUserLibraryIndex,
} from '../../../src/core/library/user-index';

const ROOT = resolve(__dirname, '..', '..', '..');

async function makeSyntheticMogrt(def: Record<string, unknown>, includeThumb = false): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('definition.json', JSON.stringify(def));
  if (includeThumb) {
    zip.file('thumb.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  return zip.generateAsync({ type: 'uint8array' });
}

describe('FEATURES §5.1–§5.2 — Library catalog', () => {
  it('validates shipped assets/library/catalog.json with all 13 categories and 66 items on disk', () => {
    const libraryRoot = resolve(ROOT, 'assets/library');
    const raw = JSON.parse(readFileSync(resolve(libraryRoot, 'catalog.json'), 'utf8'));
    const res = validateLibraryCatalog(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.categories).toHaveLength(13);
      expect(res.value.categories.map((c) => c.id)).toEqual(LIBRARY_CATEGORIES.map((c) => c.id));
      expect(res.value.categories.some((c) => c.id === 'sfx')).toBe(true);
      expect(res.value.items).toHaveLength(66);
      expect(new Set(res.value.items.map((i) => i.id)).size).toBe(66);
      expect(res.value.items.filter((i) => i.kind === 'preset')).toHaveLength(27);
      expect(res.value.items.filter((i) => i.kind === 'media')).toHaveLength(16);
      expect(res.value.items.filter((i) => i.kind === 'sfx')).toHaveLength(23);
      for (const item of res.value.items) {
        expect(existsSync(resolve(libraryRoot, item.file)), `missing asset: ${item.file}`).toBe(true);
        expect(existsSync(resolve(libraryRoot, item.preview.poster)), `missing poster: ${item.preview.poster}`).toBe(
          true,
        );
      }
    }
  });

  it('rejects malformed catalogs', () => {
    expect(validateLibraryCatalog(null).ok).toBe(false);
    expect(validateLibraryCatalog({ version: 2, categories: [], items: [] }).ok).toBe(false);
    expect(
      validateLibraryCatalog({
        version: 1,
        categories: [{ id: 'not-a-category', name: 'Bad' }],
        items: [],
      }).ok,
    ).toBe(false);
  });

  it('filters by category, aspect, favorites, and diacritic-insensitive query', () => {
    const catalog: LibraryCatalog = {
      ...createEmptyLibraryCatalog(),
      items: [
        {
          id: 'text.lower-third-pl',
          category: 'text',
          name: 'Żółty Podpis',
          tags: ['lower third', 'tytuł'],
          kind: 'mogrt',
          file: 'text/lower.mogrt',
          preview: { poster: 'text/lower.png' },
          aspect: '16:9',
          durationSec: 4,
        },
        {
          id: 'transitions.whip',
          category: 'transitions',
          name: 'Whip Pan',
          tags: ['fast', 'swish'],
          kind: 'transition-mogrt',
          file: 'transitions/whip.mogrt',
          preview: { poster: 'transitions/whip.png' },
          aspect: 'any',
          durationSec: 0.5,
        },
      ],
    };

    expect(filterLibraryItems(catalog, { category: 'text' }).map((i) => i.id)).toEqual(['text.lower-third-pl']);
    expect(filterLibraryItems(catalog, { aspect: '9:16' }).map((i) => i.id)).toEqual(['transitions.whip']);
    expect(filterLibraryItems(catalog, { query: 'zolty' }).map((i) => i.id)).toEqual(['text.lower-third-pl']);
    expect(
      filterLibraryItems(catalog, { category: 'favorites', favoriteIds: new Set(['transitions.whip']) }).map(
        (i) => i.id,
      ),
    ).toEqual(['transitions.whip']);
  });

  it('plans insert for regular MOGRT (lowest free unlocked track) and transition MOGRT (centred on edit)', () => {
    const tracks = [
      { index: 0, locked: false, clips: [{ startSec: 0, endSec: 5 }, { startSec: 5, endSec: 10 }] },
      { index: 1, locked: true, clips: [] },
      { index: 2, locked: false, clips: [] },
    ];

    const regular = planLibraryInsert({ kind: 'mogrt', durationSec: 2 }, { playheadSec: 3, videoTracks: tracks });
    expect(regular).toEqual({
      startSec: 3,
      endSec: 5,
      trackIndex: 2,
      needsNewTrack: false,
      centeredOnEdit: false,
    });

    const trans = planLibraryInsert(
      { kind: 'transition-mogrt', durationSec: 1 },
      { playheadSec: 5.2, videoTracks: tracks, selectedTrackIndex: 0 },
    );
    expect(trans.centeredOnEdit).toBe(true);
    expect(trans.startSec).toBeCloseTo(4.5, 6);
    expect(trans.endSec).toBeCloseTo(5.5, 6);
    expect(trans.trackIndex).toBe(1);
  });
});

describe('FEATURES §6.1–§6.2 — User Library index', () => {
  it('detects kinds by extension, SFX folder, and short audio duration', () => {
    expect(detectKindByExtension('/a/title.mogrt')).toBe('mogrt');
    expect(detectKindByExtension('C:\\proj\\Edit.PRPROJ')).toBe('prproj-sequence');
    expect(detectKindByExtension('/clips/broll.MOV')).toBe('video');
    expect(detectKindByExtension('/img/logo.PNG')).toBe('image');
    expect(detectKindByExtension('/audio/song.wav', { durationSec: 120 })).toBe('audio');
    expect(detectKindByExtension('/audio/whoosh.wav', { durationSec: 1.8 })).toBe('sfx');
    expect(detectKindByExtension('/audio/hit.mp3', { folderName: 'My SFX' })).toBe('sfx');
    expect(detectKindByExtension('/doc/readme.txt')).toBeNull();
  });

  it('supports folder & item CRUD, cycle protection, and ON TIMELINE usage mapping', () => {
    let idx = createEmptyUserLibraryIndex();
    const r1 = addUserFolder(idx, { id: 'f1', name: 'Footage', parentId: null });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    idx = r1.value;

    const r2 = addUserFolder(idx, { id: 'f2', name: 'B-Roll', parentId: 'f1' });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    idx = r2.value;

    // Cannot move f1 into its own descendant f2
    expect(moveUserFolder(idx, 'f1', 'f2').ok).toBe(false);

    const renF = renameUserFolder(idx, 'f2', 'Aerials');
    expect(renF.ok).toBe(true);
    if (!renF.ok) return;
    idx = renF.value;

    const colF = setUserFolderColor(idx, 'f2', '#f59e0b');
    expect(colF.ok).toBe(true);
    if (!colF.ok) return;
    idx = colF.value;

    const addIt = addUserItem(idx, {
      id: 'i1',
      folderId: 'f2',
      name: 'Drone.mp4',
      tags: ['sky'],
      addedAt: '2026-12-01T00:00:00Z',
      kind: 'video',
      path: 'C:\\Media\\Drone.mp4',
      copied: false,
      meta: { sizeBytes: 1024, durationSec: 12 },
    });
    expect(addIt.ok).toBe(true);
    if (!addIt.ok) return;
    idx = addIt.value;

    const tagged = updateUserItemTags(idx, 'i1', ['sky', '4k', 'sky']);
    expect(tagged.ok && tagged.value.items[0]?.tags).toEqual(['sky', '4k']);
    if (!tagged.ok) return;
    idx = tagged.value;

    const renamed = renameUserItem(idx, 'i1', 'Drone Hero.mp4');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    idx = renamed.value;

    const moved = moveUserItem(idx, 'i1', 'f1');
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    idx = moved.value;

    const relinked = relinkUserItem(idx, 'i1', '/media/drone.mp4');
    expect(relinked.ok).toBe(true);
    if (!relinked.ok) return;
    idx = relinked.value;

    expect(validateUserLibraryIndex(idx).ok).toBe(true);

    const onTimeline = computeOnTimelineMap(
      idx.items,
      [{ nodeId: 'pi-1', mediaPath: '\\MEDIA\\DRONE.MP4' }],
      { 'pi-1': [{ sequenceId: 'seq-1', count: 3 }, { sequenceId: 'seq-2', count: 1 }] },
      'seq-1',
    );
    expect(onTimeline).toEqual({ i1: 3 });

    const delIt = deleteUserItem(idx, 'i1');
    expect(delIt.ok && delIt.value.index.items).toHaveLength(0);
    if (!delIt.ok) return;

    const delFolder = deleteUserFolder(delIt.value.index, 'f1', { deleteSubtree: true });
    expect(delFolder.ok && delFolder.value.index.folders).toHaveLength(0);
  });
});

describe('FEATURES §3.4 — MOGRT contract inspector', () => {
  it('accepts a compliant caption MOGRT and reads glyphsVerified + thumbnail', async () => {
    const bytes = await makeSyntheticMogrt(
      {
        capsuleName: 'Karaoke Bold',
        glyphsVerified: true,
        clientControls: [
          { uiName: { strDB: 'TX Text' }, type: 6 },
          { uiName: { strDB: 'TX Active Word' }, type: 2 },
          { uiName: { strDB: 'TX Active Color' }, type: 4 },
          { uiName: { strDB: 'TX Font' }, type: 'font' },
        ],
      },
      true,
    );

    const res = await validateCaptionMogrt(bytes);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.compatibleCaptionTemplate).toBe(true);
      expect(res.value.glyphsVerified).toBe(true);
      expect(res.value.hasThumbnail).toBe(true);
      expect(res.value.editable.textParams).toContain('TX Text');
      expect(res.value.editable.colorParams).toContain('TX Active Color');
      expect(res.value.editable.fontParams).toContain('TX Font');
    }
  });

  it('rejects a MOGRT missing TX Active Word with a clear reason', async () => {
    const bytes = await makeSyntheticMogrt({
      capsuleName: 'Broken Template',
      clientControls: [{ uiName: 'TX Text', type: 6 }],
    });
    const inspected = await inspectMogrt(bytes);
    expect(inspected.ok).toBe(true);
    if (inspected.ok) {
      expect(inspected.value.compatibleCaptionTemplate).toBe(false);
      expect(inspected.value.missingRequired).toEqual(['TX Active Word']);
    }

    const validated = await validateCaptionMogrt(bytes);
    expect(validated.ok).toBe(false);
    if (!validated.ok) {
      expect(validated.error[0]).toContain('TX Active Word');
    }
  });
});

describe('FEATURES §6.2 — .prproj streaming inflate & sequence listing', () => {
  it('lists sequences from gzipped .prproj fixture and ignores nested TrackGroup names', async () => {
    const fixtureModUrl = pathToFileURL(resolve(ROOT, 'tests/fixtures/make-prproj.mjs')).href;
    const mod = (await import(fixtureModUrl)) as { makePrprojBytes: () => Uint8Array };
    const bytes = mod.makePrprojBytes();
    const res = listPrprojSequences(bytes);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual([
        { sequenceId: 'seq-uid-001', sequenceName: 'Main Edit 16:9' },
        { sequenceId: 'seq-uid-002', sequenceName: 'Reels Cut 9:16 & Social' },
        { sequenceId: 'seq-uid-003', sequenceName: 'Intro — Polski' },
      ]);
    }
  });

  it('rejects empty or corrupted binary input', () => {
    expect(listPrprojSequences(new Uint8Array()).ok).toBe(false);
    expect(listPrprojSequences(new Uint8Array([0x1f, 0x8b, 0x00, 0x01])).ok).toBe(false);
  });
});
