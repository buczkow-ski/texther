// spec: ARCHITECTURE §2, FEATURES §7 (Modeless SearchBar popup backed by real core/search registry, fuzzy ranker, Escape & auto-close)
import '../panel/styles/tokens.css';
import '../panel/styles/base.css';
import '../panel/styles/components.css';

import { createCepBridge, getCsInterface, isCepEnvironment } from '../bridge/cep-bridge';
import { ANIMATION_CATALOG } from '../core/animation/catalog/index';
import { type TxMacro } from '../core/macros/schema';
import { validateMacro } from '../core/macros/validate';
import { MCP_KNOWN_COMMANDS } from '../core/mcp/types';
import { BUILTIN_PREMIERE_COMMANDS } from '../core/search/data/premiere-commands';
import { prepareSearchEntry, rankSearchEntries, type SearchEntry } from '../core/search/rank';
import { parseSearchPrefix } from '../core/search/registry';
import { createI18n, resolveLocale } from '../panel/i18n/index';

export interface SearchBarHandle {
  setQuery(query: string): void;
  setMacros(macros: readonly TxMacro[]): void;
  destroy(): void;
}

function buildSearchEntries(
  i18n: ReturnType<typeof createI18n>,
  macros: readonly TxMacro[] = [],
): SearchEntry[] {
  const entries: SearchEntry[] = [];

  for (const c of MCP_KNOWN_COMMANDS) {
    entries.push(
      prepareSearchEntry({
        id: c.id,
        title: c.title,
        category: 'texther',
        keywords: [c.id, c.category],
      }),
    );
  }

  for (const cmd of BUILTIN_PREMIERE_COMMANDS) {
    entries.push(
      prepareSearchEntry({
        id: cmd.id,
        title: cmd.title,
        category: cmd.category,
        keywords: [cmd.id, ...cmd.keywords],
      }),
    );
  }

  for (const anim of ANIMATION_CATALOG) {
    entries.push(
      prepareSearchEntry({
        id: `animation.${anim.id}`,
        title: `${i18n.t('manual.title')}: ${anim.name}`,
        category: 'animation',
        keywords: [anim.id, anim.category],
      }),
    );
  }

  for (const macro of macros) {
    entries.push(
      prepareSearchEntry({
        id: `macro.${macro.id}`,
        title: macro.name,
        category: 'macro',
        keywords: [macro.id, 'macro'],
      }),
    );
  }

  return entries;
}

export function mountSearchBar(
  rootEl: HTMLElement,
  opts: {
    onRun: (commandId: string) => void;
    onClose?: () => void;
    locale?: string;
    initialQuery?: string;
    macros?: readonly TxMacro[];
  },
): SearchBarHandle {
  const i18n = createI18n(resolveLocale('auto', [opts.locale, navigator.language]));
  let allEntries = buildSearchEntries(i18n, opts.macros ?? []);
  rootEl.innerHTML = '';

  const wrap = document.createElement('div');
  wrap.className = 'tx-col';
  wrap.style.height = '100%';
  wrap.style.padding = 'var(--tx-space-5)';

  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'tx-input';
  input.placeholder = i18n.t('common.search');
  input.setAttribute('aria-label', i18n.t('tab.search'));
  if (opts.initialQuery) {
    input.value = opts.initialQuery;
  }

  const list = document.createElement('div');
  list.className = 'tx-col tx-scroll';
  list.style.flex = '1';
  list.style.minHeight = '0';
  list.setAttribute('role', 'listbox');

  let selectedIdx = 0;
  let visible: SearchEntry[] = [];

  const executeAndClose = (commandId: string): void => {
    opts.onRun(commandId);
    opts.onClose?.();
  };

  const renderList = (): void => {
    const parsed = parseSearchPrefix(input.value);
    const ranked = rankSearchEntries(allEntries, parsed.query, {
      nowMs: Date.now(),
      favorites: new Set<string>(),
      stats: {},
      ...(parsed.categories ? { categories: parsed.categories } : {}),
      limit: 25,
    });
    visible = ranked.map((r) => r.entry);
    selectedIdx = Math.min(selectedIdx, Math.max(0, visible.length - 1));
    list.innerHTML = '';
    visible.forEach((item, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'tx-btn tx-btn--ghost tx-row tx-row--between';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(idx === selectedIdx));
      if (idx === selectedIdx) row.style.background = 'var(--tx-accent-soft)';
      const title = document.createElement('span');
      title.textContent = item.title;
      const badge = document.createElement('span');
      badge.className = 'tx-badge';
      badge.textContent = item.category;
      row.append(title, badge);
      row.addEventListener('click', () => executeAndClose(item.id));
      list.appendChild(row);
    });
  };

  input.addEventListener('input', () => {
    selectedIdx = 0;
    renderList();
  });

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      selectedIdx = Math.min(visible.length - 1, selectedIdx + 1);
      renderList();
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      selectedIdx = Math.max(0, selectedIdx - 1);
      renderList();
    } else if (ev.key === 'Enter' && visible[selectedIdx]) {
      ev.preventDefault();
      executeAndClose(visible[selectedIdx]!.id);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      opts.onClose?.();
    }
  });

  const onWindowKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      opts.onClose?.();
    }
  };
  window.addEventListener('keydown', onWindowKeydown);

  wrap.append(input, list);
  rootEl.appendChild(wrap);
  renderList();
  input.focus();

  return {
    setQuery(query: string) {
      input.value = query;
      selectedIdx = 0;
      renderList();
      input.focus();
    },
    setMacros(macros: readonly TxMacro[]) {
      allEntries = buildSearchEntries(i18n, macros);
      renderList();
    },
    destroy() {
      window.removeEventListener('keydown', onWindowKeydown);
      rootEl.innerHTML = '';
    },
  };
}

function closeSearchBarWindow(): void {
  try {
    const cs = getCsInterface() as { closeExtension?: () => void } | null;
    if (typeof cs?.closeExtension === 'function') {
      cs.closeExtension();
      return;
    }
  } catch {
    // Fall back to window.close
  }
  try {
    window.close();
  } catch {
    // Ignore when not closable
  }
}

function boot(): void {
  const rootEl = document.getElementById('app');
  if (!rootEl) return;
  if (isCepEnvironment()) {
    const bridge = createCepBridge();
    const handle = mountSearchBar(rootEl, {
      locale: bridge.env.uiLocale,
      onRun: (commandId) => bridge.bus.emit('com.texther.command.run', { commandId, source: 'searchbar' }),
      onClose: closeSearchBarWindow,
    });
    void bridge.store
      .readJson<unknown>('macros/index.json', () => [])
      .then((raw) => {
        if (!Array.isArray(raw)) return;
        const valid: TxMacro[] = [];
        const emptyCtx = { knownCommands: new Set<string>(), macros: new Map<string, TxMacro>() };
        for (const item of raw) {
          const checked = validateMacro(item, emptyCtx);
          if (checked.ok) valid.push(checked.value);
        }
        handle.setMacros(valid);
      })
      .catch(() => {});
    bridge.bus.on('com.texther.searchbar.open', ({ query }) => {
      if (typeof query === 'string') {
        handle.setQuery(query);
      }
    });
  } else {
    const targetOrigin =
      window.location.origin && window.location.origin !== 'null' ? window.location.origin : window.location.href;
    mountSearchBar(rootEl, {
      onRun: (commandId) => {
        window.parent?.postMessage({ type: 'texther.command.run', commandId }, targetOrigin);
      },
      onClose: () => {
        window.parent?.postMessage({ type: 'texther.searchbar.close' }, targetOrigin);
      },
    });
  }
}

try {
  boot();
} catch (err: unknown) {
  const rootEl = document.getElementById('app');
  if (rootEl) {
    const pre = document.createElement('pre');
    pre.className = 'tx-card tx-mono tx-caption';
    pre.style.margin = '12px';
    pre.style.whiteSpace = 'pre-wrap';
    pre.textContent = `Texther Search boot error:\n${err instanceof Error ? err.message : String(err)}`;
    rootEl.innerHTML = '';
    rootEl.appendChild(pre);
  }
}
