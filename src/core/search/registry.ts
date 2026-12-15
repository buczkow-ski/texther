// spec: FEATURES §0.4, §7.1, §7.2, ARCHITECTURE §7.4
import type { CommandSource, SearchCategory } from '../model/ids';
import { err, ok, type Result } from '../util/result';
import type { CommandTarget } from './data/premiere-commands';
import {
  prepareSearchEntry,
  rankSearchEntries,
  type RankedSearchResult,
  type RankOptions,
  type SearchEntry,
  type SearchUsageStats,
} from './rank';

export interface CommandResult {
  ok: boolean;
  message?: string;
  data?: unknown;
  error?: string;
}

export interface CommandContext {
  source: CommandSource;
  nowMs: number;
  signal?: AbortSignal;
  /** Opaque host/bridge hooks supplied by the caller; core never imports bridge directly. */
  services?: Record<string, unknown>;
}

export interface CommandDescriptor {
  id: string;
  title: string;
  subtitle?: string;
  category: SearchCategory;
  keywords: readonly string[];
  icon: string;
  target: CommandTarget;
  shortcut?: string;
  destructive?: boolean;
  run(args: Record<string, unknown> | undefined, ctx: CommandContext): Promise<CommandResult>;
  available?(ctx: CommandContext): true | string;
}

export interface PrefixParseResult {
  prefix: '>' | '@' | '~' | '$' | '/' | '#' | null;
  query: string;
  categories: ReadonlySet<SearchCategory> | undefined;
}

const PREFIX_CATEGORY_MAP: Readonly<Record<string, ReadonlySet<SearchCategory>>> = {
  '>': new Set<SearchCategory>(['premiere', 'texther']),
  '@': new Set<SearchCategory>(['videoEffect', 'audioEffect']),
  '~': new Set<SearchCategory>(['videoTransition', 'audioTransition']),
  $: new Set<SearchCategory>(['preset']),
  '/': new Set<SearchCategory>(['library', 'animation']),
  '#': new Set<SearchCategory>(['macro']),
};

export function parseSearchPrefix(rawInput: string): PrefixParseResult {
  const trimmedStart = rawInput.trimStart();
  if (trimmedStart.length > 0) {
    const first = trimmedStart[0]!;
    const cats = PREFIX_CATEGORY_MAP[first];
    if (cats) {
      return {
        prefix: first as PrefixParseResult['prefix'],
        query: trimmedStart.slice(1).trim(),
        categories: cats,
      };
    }
  }
  return {
    prefix: null,
    query: trimmedStart.trim(),
    categories: undefined,
  };
}

export function recordCommandUsage(
  stats: Readonly<SearchUsageStats>,
  id: string,
  nowMs: number,
): SearchUsageStats {
  const prev = stats[id];
  return {
    ...stats,
    [id]: {
      count: (prev?.count ?? 0) + 1,
      lastUsedMs: nowMs,
    },
  };
}

export interface CommandRegistry {
  register(cmd: CommandDescriptor): void;
  registerMany(cmds: readonly CommandDescriptor[]): void;
  unregister(id: string): boolean;
  unregisterByPrefix(prefix: string): number;
  get(id: string): CommandDescriptor | undefined;
  has(id: string): boolean;
  list(): CommandDescriptor[];
  ids(): Set<string>;
  search(
    rawQuery: string,
    opts?: Omit<RankOptions, 'categories'> & { categories?: ReadonlySet<SearchCategory> },
  ): RankedSearchResult<SearchEntry>[];
}

export function createCommandRegistry(initial: readonly CommandDescriptor[] = []): CommandRegistry {
  const map = new Map<string, CommandDescriptor>();
  const entryCache = new Map<string, SearchEntry>();

  function toEntry(cmd: CommandDescriptor): SearchEntry {
    return prepareSearchEntry({
      id: cmd.id,
      title: cmd.title,
      ...(cmd.subtitle !== undefined ? { subtitle: cmd.subtitle } : {}),
      category: cmd.category,
      keywords: cmd.keywords,
      icon: cmd.icon,
      ...(cmd.shortcut !== undefined ? { shortcut: cmd.shortcut } : {}),
    });
  }

  const registry: CommandRegistry = {
    register(cmd) {
      map.set(cmd.id, cmd);
      entryCache.set(cmd.id, toEntry(cmd));
    },
    registerMany(cmds) {
      for (const cmd of cmds) {
        map.set(cmd.id, cmd);
        entryCache.set(cmd.id, toEntry(cmd));
      }
    },
    unregister(id) {
      entryCache.delete(id);
      return map.delete(id);
    },
    unregisterByPrefix(prefix) {
      let removed = 0;
      for (const id of [...map.keys()]) {
        if (id.startsWith(prefix)) {
          map.delete(id);
          entryCache.delete(id);
          removed += 1;
        }
      }
      return removed;
    },
    get(id) {
      return map.get(id);
    },
    has(id) {
      return map.has(id);
    },
    list() {
      return [...map.values()];
    },
    ids() {
      return new Set(map.keys());
    },
    search(rawQuery, opts = {}) {
      const parsed = parseSearchPrefix(rawQuery);
      const categories = opts.categories ?? parsed.categories;
      const rankOpts: RankOptions = {
        ...(opts.favorites !== undefined ? { favorites: opts.favorites } : {}),
        ...(opts.stats !== undefined ? { stats: opts.stats } : {}),
        ...(opts.nowMs !== undefined ? { nowMs: opts.nowMs } : {}),
        ...(categories !== undefined ? { categories } : {}),
        ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
      };
      return rankSearchEntries([...entryCache.values()], parsed.query, rankOpts);
    },
  };

  if (initial.length > 0) {
    registry.registerMany(initial);
  }
  return registry;
}

export interface RunCommandError {
  code: 'NOT_FOUND' | 'UNAVAILABLE' | 'EXECUTION_FAILED';
  message: string;
}

export async function runCommand(
  registry: CommandRegistry,
  id: string,
  args: Record<string, unknown> | undefined,
  ctx: CommandContext,
): Promise<Result<CommandResult, RunCommandError>> {
  const cmd = registry.get(id);
  if (!cmd) {
    return err({ code: 'NOT_FOUND', message: `Unknown command "${id}"` });
  }
  if (cmd.available) {
    const avail = cmd.available(ctx);
    if (avail !== true) {
      return err({ code: 'UNAVAILABLE', message: avail });
    }
  }
  try {
    const res = await cmd.run(args, ctx);
    if (!res.ok) {
      return err({ code: 'EXECUTION_FAILED', message: res.error ?? 'Command failed' });
    }
    return ok(res);
  } catch (e) {
    return err({
      code: 'EXECUTION_FAILED',
      message: e instanceof Error ? e.message : String(e),
    });
  }
}
