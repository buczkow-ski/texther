// spec: FEATURES §7.3 (SearchBar ranking formula)
import type { SearchCategory } from '../model/ids';
import { fuzzyScore, normalizeForSearch } from './fuzzy';

export interface SearchEntry {
  id: string;
  title: string;
  subtitle?: string;
  category: SearchCategory;
  keywords: readonly string[];
  icon?: string;
  shortcut?: string;
  /** Optional pre-normalized fields to accelerate repeated queries over large catalogs. */
  _normTitle?: string;
  _normSubtitle?: string;
  _normKeywords?: readonly string[];
}

export interface SearchUsageEntry {
  count: number;
  lastUsedMs: number;
}

export type SearchUsageStats = Record<string, SearchUsageEntry>;

export interface RankOptions {
  favorites?: ReadonlySet<string>;
  stats?: Readonly<SearchUsageStats>;
  nowMs?: number;
  categories?: ReadonlySet<SearchCategory>;
  limit?: number;
}

export interface RankedSearchResult<T extends SearchEntry = SearchEntry> {
  entry: T;
  score: number;
}

const MS_PER_DAY = 86_400_000;
const FAVOURITE_BOOST = 0.5;
const USE_COUNT_WEIGHT = 0.15;
const RECENCY_WEIGHT = 0.3;
const RECENCY_DECAY_DAYS = 7;
const RECENT_EMPTY_QUERY_LIMIT = 20;

export function prepareSearchEntry<T extends SearchEntry>(entry: T): T {
  return {
    ...entry,
    _normTitle: normalizeForSearch(entry.title),
    _normSubtitle: entry.subtitle ? normalizeForSearch(entry.subtitle) : '',
    _normKeywords: entry.keywords.map((k) => normalizeForSearch(k)),
  };
}

function computeStaticBoost(
  id: string,
  favorites: ReadonlySet<string> | undefined,
  stats: Readonly<SearchUsageStats> | undefined,
  nowMs: number,
): number {
  let boost = 0;
  if (favorites && favorites.has(id)) {
    boost += FAVOURITE_BOOST;
  }
  if (stats) {
    const st = stats[id];
    if (st) {
      if (st.count > 0) {
        boost += Math.log2(1 + st.count) * USE_COUNT_WEIGHT;
      }
      if (st.lastUsedMs > 0) {
        const deltaDays = Math.max(0, (nowMs - st.lastUsedMs) / MS_PER_DAY);
        boost += RECENCY_WEIGHT * Math.exp(-deltaDays / RECENCY_DECAY_DAYS);
      }
    }
  }
  return boost;
}

/**
 * Ranks SearchBar entries per FEATURES §7.3:
 * score = fuzzy(query, title)*1.0 + fuzzy(query, keywords)*0.6 + fuzzy(query, subtitle)*0.3
 *       + favouriteBoost (0.5) + log2(1 + useCount)*0.15 + recencyBoost (0.3 * e^(-deltaDays/7))
 * Ties broken alphabetically by title, then id.
 */
export function rankSearchEntries<T extends SearchEntry>(
  entries: readonly T[],
  rawQuery: string,
  opts: RankOptions = {},
): RankedSearchResult<T>[] {
  const trimmed = rawQuery.trim();
  const nowMs = opts.nowMs ?? 0;
  const favorites = opts.favorites;
  const stats = opts.stats;
  const categories = opts.categories;
  const limit = opts.limit;

  // Empty query: Favourites -> Recent (last 20) -> Suggested (alphabetical)
  if (trimmed.length === 0) {
    const favs: RankedSearchResult<T>[] = [];
    const recents: { entry: T; lastUsed: number; score: number }[] = [];
    const rest: RankedSearchResult<T>[] = [];

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (categories && !categories.has(entry.category)) continue;
      const boost = computeStaticBoost(entry.id, favorites, stats, nowMs);
      if (favorites && favorites.has(entry.id)) {
        favs.push({ entry, score: 100 + boost });
      } else {
        const st = stats?.[entry.id];
        if (st && st.lastUsedMs > 0) {
          recents.push({ entry, lastUsed: st.lastUsedMs, score: 50 + boost });
        } else {
          rest.push({ entry, score: boost });
        }
      }
    }

    favs.sort((a, b) => b.score - a.score || (a.entry.title < b.entry.title ? -1 : a.entry.title > b.entry.title ? 1 : 0));
    recents.sort((a, b) => b.lastUsed - a.lastUsed || (a.entry.title < b.entry.title ? -1 : 1));
    const topRecents = recents.slice(0, RECENT_EMPTY_QUERY_LIMIT).map((r) => ({ entry: r.entry, score: r.score }));
    const overflowRecents = recents.slice(RECENT_EMPTY_QUERY_LIMIT).map((r) => ({ entry: r.entry, score: r.score - 50 }));
    const suggested = [...overflowRecents, ...rest];
    suggested.sort((a, b) => b.score - a.score || (a.entry.title < b.entry.title ? -1 : a.entry.title > b.entry.title ? 1 : 0));

    const combined = [...favs, ...topRecents, ...suggested];
    return limit !== undefined ? combined.slice(0, limit) : combined;
  }

  const normQuery = normalizeForSearch(trimmed);
  const results: RankedSearchResult<T>[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (categories && !categories.has(entry.category)) continue;

    const normTitle = entry._normTitle ?? normalizeForSearch(entry.title);
    const titleScore = fuzzyScore(trimmed, entry.title, normQuery, normTitle);

    let bestKwScore = 0;
    const kws = entry.keywords;
    const normKws = entry._normKeywords;
    for (let k = 0; k < kws.length; k++) {
      const kw = kws[k]!;
      const nkw = normKws ? normKws[k] : undefined;
      const ks = fuzzyScore(trimmed, kw, normQuery, nkw);
      if (ks > bestKwScore) bestKwScore = ks;
    }

    let subScore = 0;
    if (entry.subtitle) {
      const normSub = entry._normSubtitle ?? normalizeForSearch(entry.subtitle);
      subScore = fuzzyScore(trimmed, entry.subtitle, normQuery, normSub);
    }

    const fuzzyTotal = titleScore * 1.0 + bestKwScore * 0.6 + subScore * 0.3;
    if (fuzzyTotal <= 0) continue;

    const total = fuzzyTotal + computeStaticBoost(entry.id, favorites, stats, nowMs);
    results.push({ entry, score: total });
  }

  results.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) > 1e-12) return diff;
    if (a.entry.title < b.entry.title) return -1;
    if (a.entry.title > b.entry.title) return 1;
    return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0;
  });

  return limit !== undefined ? results.slice(0, limit) : results;
}
