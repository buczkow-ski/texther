// spec: FEATURES §12, LOCALIZATION §3.4, §5, PLAN Phase 10 (27-language feedback extraction & marker sync)
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_NOTES_LANG_CODES,
  NOTES_TIME_WORDS,
  type NotesLangCode,
} from '../../../src/core/notes/data/time-words';
import {
  extractFeedback,
  normalizeDigitsAndDashes,
} from '../../../src/core/notes/extract';
import {
  createEmptyNotebookSet,
  validateNotebookSet,
  type Note,
} from '../../../src/core/notes/model';
import {
  diffMarkers,
  formatMarkerTag,
  type SyncMarkerInfo,
} from '../../../src/core/notes/sync';
import { formatTicks, secondsToTicks } from '../../../src/core/time/ticks';

const ROOT = resolve(__dirname, '..', '..', '..');
const FIXTURE_DIR = resolve(ROOT, 'tests', 'fixtures', 'feedback');

interface ExpectedFeedbackFile {
  lang: NotesLangCode;
  fps: number;
  items: { tcSec: number; endSec?: number; text: string }[];
}

describe('FEATURES §12.3 — 27-language Notes feedback extraction', () => {
  it('defines all 27 languages in time-words.ts and ships fixtures for every single one', () => {
    expect(NOTES_TIME_WORDS).toHaveLength(27);
    expect(ALL_NOTES_LANG_CODES).toHaveLength(27);

    // Polish fixture must have >= 25 lines (LOCALIZATION §5)
    const plText = readFileSync(resolve(FIXTURE_DIR, 'pl.txt'), 'utf8');
    const plLines = plText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    expect(plLines.length).toBeGreaterThanOrEqual(25);
  });

  it.each(ALL_NOTES_LANG_CODES)('extracts exact timestamps, ranges, and text for %s fixture', (lang) => {
    const txtPath = resolve(FIXTURE_DIR, `${lang}.txt`);
    const jsonPath = resolve(FIXTURE_DIR, `${lang}.expected.json`);
    expect(existsSync(txtPath), `Missing ${txtPath}`).toBe(true);
    expect(existsSync(jsonPath), `Missing ${jsonPath}`).toBe(true);

    const raw = readFileSync(txtPath, 'utf8');
    const expected = JSON.parse(readFileSync(jsonPath, 'utf8')) as ExpectedFeedbackFile;

    const extracted = extractFeedback(raw, { languages: [lang], fps: expected.fps });
    const simplified = extracted.map((it) => ({
      tcSec: it.tcSec,
      ...(it.endSec !== undefined ? { endSec: it.endSec } : {}),
      text: it.text,
    }));

    expect(simplified).toEqual(expected.items);

    // Also verify auto mode matches identically for Polish & English
    if (lang === 'pl' || lang === 'en') {
      const autoExtracted = extractFeedback(raw, { languages: 'auto', fps: expected.fps }).map((it) => ({
        tcSec: it.tcSec,
        ...(it.endSec !== undefined ? { endSec: it.endSec } : {}),
        text: it.text,
      }));
      expect(autoExtracted).toEqual(expected.items);
    }
  });

  it('normalizes Arabic-Indic, Persian, Devanagari, full-width digits and skips prices/out-of-range timestamps', () => {
    expect(normalizeDigitsAndDashes('١:٢٣ ۰:۴۵ १:३० １：２３ – — −')).toBe('1:23 0:45 1:30 1:23 - - -');

    const text = [
      'Price is $1.99 on screen',
      'at 0.45 fix price tag',
      '99:00 way beyond sequence duration',
    ].join('\n');
    const res = extractFeedback(text, { languages: ['en'], fps: 25, sequenceDurationSec: 120 });
    expect(res).toHaveLength(1);
    expect(res[0]?.tcSec).toBe(45);
    expect(res[0]?.text).toBe('fix price tag');
  });
});

describe('FEATURES §12.1–§12.2 — NotebookSet validation & two-way marker sync', () => {
  it('validates NotebookSet model', () => {
    const set = createEmptyNotebookSet('proj_123');
    expect(validateNotebookSet(set).ok).toBe(true);
    expect(validateNotebookSet({ version: 2 }).ok).toBe(false);
  });

  it('handles create, push update, pull update, delete/unlink, orphan remove, and untagged import', () => {
    const notes: Note[] = [
      // 1. New note with tcSec -> create marker
      {
        id: 'n-create',
        text: 'New note to push',
        done: false,
        createdAt: '2026-12-02T10:00:00Z',
        updatedAt: '2026-12-02T10:00:00Z',
        tcSec: 10,
        source: 'manual',
      },
      // 2. Synced note edited more recently in Texther -> update marker
      {
        id: 'n-push',
        text: 'Updated in Texther',
        done: false,
        createdAt: '2026-12-02T10:00:00Z',
        updatedAt: '2026-12-02T10:05:00Z',
        tcSec: 20,
        endSec: 25,
        markerGuid: 'mk-push',
        source: 'feedback',
      },
      // 3. Synced note unchanged in Texther, but marker moved & edited in Premiere -> pull update
      {
        id: 'n-pull',
        text: 'Original text',
        done: false,
        createdAt: '2026-12-02T10:00:00Z',
        updatedAt: '2026-12-02T10:00:00Z',
        tcSec: 30,
        markerGuid: 'mk-pull',
        source: 'manual',
      },
      // 4. Previously synced note whose marker was deleted in Premiere -> unlink
      {
        id: 'n-unlinked',
        text: 'Marker removed in Premiere',
        done: false,
        createdAt: '2026-12-02T10:00:00Z',
        updatedAt: '2026-12-02T10:00:00Z',
        tcSec: 40,
        markerGuid: 'mk-gone',
        source: 'manual',
      },
    ];

    const markers: SyncMarkerInfo[] = [
      {
        guid: 'mk-push',
        startTicks: formatTicks(secondsToTicks(20)),
        endTicks: formatTicks(secondsToTicks(20)),
        name: 'Old text',
        comments: `Old text\n${formatMarkerTag('n-push')}`,
        colorIndex: 0,
      },
      {
        guid: 'mk-pull',
        startTicks: formatTicks(secondsToTicks(35)),
        endTicks: formatTicks(secondsToTicks(38)),
        name: 'Edited in Premiere',
        comments: `Edited in Premiere\n${formatMarkerTag('n-pull')}`,
        colorIndex: 0,
      },
      // Orphaned tagged marker (note deleted) -> remove
      {
        guid: 'mk-orphan',
        startTicks: formatTicks(secondsToTicks(50)),
        endTicks: formatTicks(secondsToTicks(50)),
        name: 'Deleted note',
        comments: `Deleted note\n${formatMarkerTag('n-deleted')}`,
        colorIndex: 0,
      },
      // Untagged Premiere marker -> import candidate
      {
        guid: 'mk-untagged',
        startTicks: formatTicks(secondsToTicks(60)),
        endTicks: formatTicks(secondsToTicks(60)),
        name: 'Client marker',
        comments: 'Fix audio level',
        colorIndex: 1,
      },
    ];

    const diff = diffMarkers(notes, markers, {
      notebookColor: 'green',
      nowIso: '2026-12-02T10:10:00Z',
      lastSyncedAt: {
        'n-push': '2026-12-02T10:02:00Z',
        'n-pull': '2026-12-02T10:02:00Z',
      },
    });

    expect(diff.create.map((c) => c.noteId)).toEqual(['n-create']);
    expect(diff.update.map((u) => u.noteId)).toEqual(['n-push']);
    expect(diff.noteUpdates).toHaveLength(1);
    expect(diff.noteUpdates[0]).toMatchObject({
      noteId: 'n-pull',
      tcSec: 35,
      endSec: 38,
      text: 'Edited in Premiere',
    });
    expect(diff.noteUnlinks).toEqual(['n-unlinked']);
    expect(diff.remove).toEqual(['mk-orphan']);
    expect(diff.importCandidates).toHaveLength(1);
    expect(diff.importCandidates[0]).toMatchObject({
      guid: 'mk-untagged',
      tcSec: 60,
      text: 'Fix audio level',
      color: 'red',
    });
  });
});
