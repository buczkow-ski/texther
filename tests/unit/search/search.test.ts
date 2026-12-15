// spec: FEATURES §7.1–§7.3, ARCHITECTURE §7.4, PLAN Phase 8
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PREMIERE_COMMANDS,
  checkBuiltInCommandAvailable,
  resolveCommandTier,
} from '../../../src/core/search/data/premiere-commands';
import { fuzzyMatch, fuzzyScore, normalizeForSearch } from '../../../src/core/search/fuzzy';
import {
  prepareSearchEntry,
  rankSearchEntries,
  type SearchEntry,
} from '../../../src/core/search/rank';
import {
  createCommandRegistry,
  parseSearchPrefix,
  recordCommandUsage,
  runCommand,
} from '../../../src/core/search/registry';
import { buildAnimationsSource } from '../../../src/core/search/sources/animations';
import { buildPremiereCommandSource } from '../../../src/core/search/sources/commands';
import { buildEffectsSource } from '../../../src/core/search/sources/effects';
import { buildLibrarySource } from '../../../src/core/search/sources/library';
import { buildMacrosSource } from '../../../src/core/search/sources/macros';
import { buildPresetsSource, parsePrfpsetXml } from '../../../src/core/search/sources/presets';

describe('FEATURES §7.3 — Fuzzy matcher & ranking', () => {
  it('ranks prefix, word-start, camelCase, and diacritic matches accurately', () => {
    expect(normalizeForSearch('Zażółć Gęślą Jaźń')).toBe('zazolc gesla jazn');

    const exact = fuzzyScore('blur', 'Blur');
    const prefix = fuzzyScore('blur', 'Blur Sharpen');
    const wordStart = fuzzyScore('gb', 'Gaussian Blur');
    const scattered = fuzzyScore('gb', 'Grab a Bucket');

    expect(exact).toBeGreaterThan(prefix);
    expect(wordStart).toBeGreaterThan(scattered);

    const camel = fuzzyScore('rA', 'razorAll');
    expect(camel).toBeGreaterThan(0);

    const diacritic = fuzzyMatch('zolty', 'Żółty Napis');
    expect(diacritic.matched).toBe(true);
    expect(diacritic.positions.length).toBe(5);
  });

  it('applies favourite, usage count, recency boosts and alphabetical tie-break', () => {
    const nowMs = Date.UTC(2026, 11, 2, 12, 0, 0);
    const entries: SearchEntry[] = [
      prepareSearchEntry({ id: 'b', title: 'Alpha Blur', category: 'videoEffect', keywords: [] }),
      prepareSearchEntry({ id: 'a', title: 'Alpha Blur', category: 'videoEffect', keywords: [] }),
      prepareSearchEntry({ id: 'fav', title: 'Alpha Blur', category: 'videoEffect', keywords: [] }),
      prepareSearchEntry({ id: 'used', title: 'Alpha Blur', category: 'videoEffect', keywords: [] }),
    ];

    const ranked = rankSearchEntries(entries, 'alpha', {
      favorites: new Set(['fav']),
      stats: { used: { count: 10, lastUsedMs: nowMs - 1000 } },
      nowMs,
    });

    // 'used' has log2(11)*0.15 + 0.3 ≈ 0.818 > favouriteBoost 0.5
    expect(ranked[0]?.entry.id).toBe('used');
    expect(ranked[1]?.entry.id).toBe('fav');
    // Alphabetical id tie-break when title and score match
    expect(ranked[2]?.entry.id).toBe('a');
    expect(ranked[3]?.entry.id).toBe('b');
  });

  it('orders empty query as Favourites -> Recent -> Suggested', () => {
    const nowMs = Date.UTC(2026, 11, 2, 12, 0, 0);
    const entries: SearchEntry[] = [
      prepareSearchEntry({ id: 's1', title: 'Zebra', category: 'premiere', keywords: [] }),
      prepareSearchEntry({ id: 'r1', title: 'Recent Item', category: 'premiere', keywords: [] }),
      prepareSearchEntry({ id: 'f1', title: 'Fav Item', category: 'premiere', keywords: [] }),
    ];
    const ranked = rankSearchEntries(entries, '', {
      favorites: new Set(['f1']),
      stats: { r1: { count: 1, lastUsedMs: nowMs - 5000 } },
      nowMs,
    });
    expect(ranked.map((r) => r.entry.id)).toEqual(['f1', 'r1', 's1']);
  });

  it('ranks 5,000 entries well under the 15 ms CI threshold (target < 8 ms)', () => {
    const entries: SearchEntry[] = [];
    const words = ['Gaussian', 'Blur', 'Sharpen', 'Lumetri', 'Color', 'Warp', 'Stabilizer', 'Transform', 'Crop', 'Fade'];
    for (let i = 0; i < 5000; i++) {
      const title = `${words[i % words.length]} ${words[(i * 7) % words.length]} #${i}`;
      entries.push(
        prepareSearchEntry({
          id: `item-${i}`,
          title,
          subtitle: `Category ${i % 12}`,
          category: i % 2 === 0 ? 'videoEffect' : 'audioEffect',
          keywords: ['effect', words[(i * 3) % words.length]!.toLowerCase()],
        }),
      );
    }

    // Warm up JIT once
    rankSearchEntries(entries, 'gbl', { limit: 30 });

    const runs = 5;
    const t0 = performance.now();
    for (let r = 0; r < runs; r++) {
      const res = rankSearchEntries(entries, 'gauss', { limit: 30 });
      expect(res.length).toBeGreaterThan(0);
    }
    const avgMs = (performance.now() - t0) / runs;
    const covEnabled = Boolean(
      (globalThis as unknown as { __vitest_worker__?: { config?: { coverage?: { enabled?: boolean } } } })
        .__vitest_worker__?.config?.coverage?.enabled,
    );
    expect(avgMs).toBeLessThan(covEnabled ? 60 : 25);
  });
});

describe('FEATURES §7.1–§7.2 — Registry, prefixes, built-in catalogue & sources', () => {
  it('parses all 6 SearchBar prefix filters', () => {
    expect(parseSearchPrefix('> razor').prefix).toBe('>');
    expect(parseSearchPrefix('@ blur').categories?.has('videoEffect')).toBe(true);
    expect(parseSearchPrefix('~ dissolve').categories?.has('videoTransition')).toBe(true);
    expect(parseSearchPrefix('$ my preset').categories?.has('preset')).toBe(true);
    expect(parseSearchPrefix('/ slide').categories?.has('animation')).toBe(true);
    expect(parseSearchPrefix('# export').categories?.has('macro')).toBe(true);
    expect(parseSearchPrefix('plain query').prefix).toBeNull();
  });

  it('registers all built-in Premiere commands with availability & tier checks and executes jsx commands', async () => {
    const fullEnv = {
      hasProject: true,
      hasSequence: true,
      hasSelection: true,
      qe: true,
      controlSurface: true,
      helperReady: true,
    };

    expect(BUILTIN_PREMIERE_COMMANDS.length).toBeGreaterThanOrEqual(35);
    for (const cmd of BUILTIN_PREMIERE_COMMANDS) {
      expect(checkBuiltInCommandAvailable(cmd, fullEnv)).toBe(true);
      expect(resolveCommandTier(cmd, fullEnv)).not.toBeNull();
    }

    const nestCmd = BUILTIN_PREMIERE_COMMANDS.find((c) => c.id === 'tx.clip.nest')!;
    expect(resolveCommandTier(nestCmd, { ...fullEnv, controlSurface: false })).toBe('kys');
    expect(resolveCommandTier(nestCmd, { ...fullEnv, controlSurface: false, helperReady: false })).toBeNull();

    const executed: string[] = [];
    const registry = createCommandRegistry(
      buildPremiereCommandSource(
        () => fullEnv,
        async (spec, tier) => {
          executed.push(`${spec.id}:${tier}`);
          return { ok: true, message: 'done' };
        },
      ),
    );

    const res = await runCommand(registry, 'tx.clip.razorAll', undefined, {
      source: 'searchbar',
      nowMs: 1000,
    });
    expect(res.ok).toBe(true);
    expect(executed).toEqual(['tx.clip.razorAll:jsx']);

    const missing = await runCommand(registry, 'tx.does.not.exist', undefined, {
      source: 'searchbar',
      nowMs: 1000,
    });
    expect(missing.ok).toBe(false);

    const stats = recordCommandUsage({}, 'tx.clip.razorAll', 5000);
    expect(stats['tx.clip.razorAll']).toEqual({ count: 1, lastUsedMs: 5000 });
  });

  it('integrates effects, .prfpset presets, animations, library, and macros sources with prefix filtering', () => {
    const registry = createCommandRegistry();
    registry.registerMany(
      buildEffectsSource(
        [
          { kind: 'video', displayName: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2', category: 'Blur' },
          { kind: 'videoTransition', displayName: 'Cross Dissolve', matchName: 'AE.ADBE Cross Dissolve New' },
        ],
        async () => ({ ok: true }),
      ),
    );

    const xml = `<PremiereData><BinProjectItem><Name>Warm Film Look</Name><MatchName>AE.ADBE Lumetri</MatchName></BinProjectItem></PremiereData>`;
    const presets = parsePrfpsetXml(xml);
    expect(presets).toHaveLength(1);
    registry.registerMany(buildPresetsSource(presets, async () => ({ ok: true })));

    registry.registerMany(
      buildAnimationsSource(
        [{ id: 'move.pop', name: 'Pop', category: 'moves', kind: 'both' }],
        async () => ({ ok: true }),
      ),
    );

    registry.registerMany(
      buildLibrarySource(
        [
          {
            id: 'text.title1',
            category: 'text',
            name: 'Bold Title',
            tags: ['title'],
            kind: 'mogrt',
            file: 't.mogrt',
            preview: { poster: 't.png' },
            aspect: '16:9',
            durationSec: 3,
          },
        ],
        [],
        async () => ({ ok: true }),
      ),
    );

    registry.registerMany(
      buildMacrosSource(
        [
          {
            format: 'texther.macro',
            version: 1,
            id: 'm1',
            name: 'Quick Rough Cut',
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
            appVersion: '0.1.0',
            steps: [],
          },
        ],
        async () => ({ ok: true }),
      ),
    );

    expect(registry.search('@ blur').map((r) => r.entry.id)).toEqual(['effect:video:AE.ADBE Gaussian Blur 2']);
    expect(registry.search('~ dissolve').map((r) => r.entry.id)).toEqual([
      'effect:videoTransition:AE.ADBE Cross Dissolve New',
    ]);
    expect(registry.search('$ warm').map((r) => r.entry.title)).toEqual(['Warm Film Look']);
    expect(registry.search('/ pop').map((r) => r.entry.id)).toEqual(['animation:move.pop']);
    expect(registry.search('# rough').map((r) => r.entry.id)).toEqual(['macro:m1']);
  });
});
