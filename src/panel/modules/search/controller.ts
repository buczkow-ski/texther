// spec: FEATURES §7 (SearchBar, Shortcuts, Macros, Deep Links controller)
import { type HotkeyBinding } from '../../../bridge/helper-types';
import { ANIMATION_CATALOG } from '../../../core/animation/catalog/index';
import { buildDeepLink } from '../../../core/deeplink/build';
import { runMacro, type MacroRunReport } from '../../../core/macros/run';
import {
  TX_MACRO_FORMAT,
  TX_MACRO_VERSION,
  type MacroStep,
  type TxMacro,
} from '../../../core/macros/schema';
import { validateMacro } from '../../../core/macros/validate';
import { MCP_KNOWN_COMMANDS } from '../../../core/mcp/types';
import { ALL_TOOL_IDS, type ToolId } from '../../../core/model/ids';
import { BUILTIN_PREMIERE_COMMANDS } from '../../../core/search/data/premiere-commands';
import { prepareSearchEntry, rankSearchEntries, type SearchEntry } from '../../../core/search/rank';
import { parseSearchPrefix } from '../../../core/search/registry';
import { type AppSettings } from '../../../core/settings/schema';
import { createId } from '../../../core/util/ids';
import { copyTextToClipboard } from '../../shell/toasts';
import { type ToolContext } from '../types';
import {
  createInitialSearchTabState,
  reduceSearchTabState,
  type SearchTabAction,
  type SearchTabState,
} from './state';

export interface SearchCommandMatch {
  id: string;
  title: string;
  category: string;
}

export interface DeepLinkOption {
  value: string;
  label: string;
}

export interface SearchTabController {
  getState(): SearchTabState;
  dispatch(action: SearchTabAction): void;
  subscribe(fn: () => void): () => void;
  load(): Promise<void>;
  filterCommands(): SearchCommandMatch[];
  runCommand(id: string): void;
  saveSearchbarShortcut(accelerator: string): Promise<void>;
  createMacro(name: string, commandId?: string): Promise<TxMacro | null>;
  addStepToMacro(macroId: string, commandId: string): Promise<TxMacro | null>;
  updateMacroName(macroId: string, name: string): Promise<TxMacro | null>;
  deleteMacro(macroId: string): Promise<void>;
  runMacroById(macroId: string): Promise<MacroRunReport | null>;
  selectDeepLinkTarget(target: string): string;
  copyDeepLink(targetOrToolId?: string): Promise<string>;
  getDeepLinkOptions(): DeepLinkOption[];
  getStepCommandOptions(): { value: string; label: string }[];
  destroy(): void;
}

export function buildHelperHotkeyBindings(s: AppSettings): HotkeyBinding[] {
  const list: HotkeyBinding[] = [];
  if (s.hotkeys.searchbar.trim()) {
    list.push({
      id: 'searchbar',
      accelerator: s.hotkeys.searchbar.trim(),
      scope: 'premiere-foreground',
    });
  }
  for (const b of s.hotkeys.bindings) {
    if (b.id && b.accelerator.trim()) {
      list.push({ id: b.id, accelerator: b.accelerator.trim(), scope: b.scope });
    }
  }
  return list;
}

export function buildDeepLinkForTarget(target: string): string {
  if (target === 'action:searchbar') {
    return buildDeepLink({ route: 'searchbar' });
  }
  if (target === 'action:paste-image') {
    return buildDeepLink({ route: 'paste-image' });
  }
  if (target === 'timer:start' || target === 'timer:stop' || target === 'timer:toggle') {
    const action = target.slice(6) as 'start' | 'stop' | 'toggle';
    return buildDeepLink({ route: 'timer', action });
  }
  const toolId = (target.startsWith('tool:') ? target.slice(5) : target) as ToolId;
  return buildDeepLink({ route: 'tool', toolId });
}

export function createSearchTabController(ctx: ToolContext): SearchTabController {
  const persistedShortcut = ctx.settings.get<string>('hotkeys.searchbar');
  let state: SearchTabState = {
    ...createInitialSearchTabState(),
    shortcutSearchbar:
      typeof persistedShortcut === 'string' && persistedShortcut.trim()
        ? persistedShortcut
        : 'Ctrl+Space',
  };

  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: SearchTabAction): void => {
    state = reduceSearchTabState(state, action);
    notify();
  };

  const unsubSettings = ctx.settings.subscribe('hotkeys', (s) => {
    if (s.hotkeys.searchbar && s.hotkeys.searchbar !== state.shortcutSearchbar) {
      dispatch({ type: 'setShortcutSearchbar', value: s.hotkeys.searchbar });
    }
  });

  const loadMacros = async (): Promise<TxMacro[]> => {
    const raw = await ctx.store.readJson<unknown>('macros/index.json', () => []);
    if (!Array.isArray(raw)) return [];
    const valid: TxMacro[] = [];
    const emptyCtx = { knownCommands: new Set<string>(), macros: new Map<string, TxMacro>() };
    for (const item of raw) {
      const checked = validateMacro(item, emptyCtx);
      if (checked.ok) valid.push(checked.value);
    }
    return valid;
  };

  const persistMacros = async (macros: TxMacro[]): Promise<void> => {
    await ctx.store.writeJson('macros/index.json', macros);
    dispatch({ type: 'setMacros', macros });
  };

  const load = async (): Promise<void> => {
    const macros = await loadMacros();
    const shortcut = ctx.settings.all().hotkeys.searchbar || state.shortcutSearchbar;
    state = { ...state, macros, shortcutSearchbar: shortcut };
    notify();
  };

  const buildUnifiedEntries = (): SearchEntry[] => {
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
          title: `${ctx.i18n.t('manual.title')}: ${anim.name}`,
          category: 'animation',
          keywords: [anim.id, anim.category],
        }),
      );
    }
    for (const macro of state.macros) {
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
  };

  const filterCommands = (): SearchCommandMatch[] => {
    const parsed = parseSearchPrefix(state.query);
    const entries = buildUnifiedEntries();
    const ranked = rankSearchEntries(entries, parsed.query, {
      nowMs: ctx.clock.now(),
      favorites: new Set<string>(),
      stats: {},
      ...(parsed.categories ? { categories: parsed.categories } : {}),
      limit: 25,
    });
    return ranked.map((r) => ({
      id: r.entry.id,
      title: r.entry.title,
      category: r.entry.category,
    }));
  };

  const runCommand = (id: string): void => {
    if (id.startsWith('macro.')) {
      const macroId = id.slice(6);
      void runMacroById(macroId).catch(() => {});
      return;
    }
    ctx.bus.emit('com.texther.command.run', { commandId: id, source: 'searchbar' });
    ctx.toast.info(ctx.i18n.t('tab.search'), id);
  };

  const saveSearchbarShortcut = async (accelerator: string): Promise<void> => {
    const trimmed = accelerator.trim();
    if (!trimmed) return;
    dispatch({ type: 'setShortcutSearchbar', value: trimmed });
    const updated = await ctx.settings.set('hotkeys.searchbar', trimmed);
    try {
      await ctx.helper.setHotkeys(buildHelperHotkeyBindings(updated));
    } catch {
      // Helper may be stopped; background will resync on reconnect
    }
    ctx.toast.success(ctx.i18n.t('search.shortcutSaved'), trimmed);
  };

  const createMacro = async (name: string, commandId?: string): Promise<TxMacro | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const nowIso = new Date(ctx.clock.now()).toISOString();
    const stepCmd = commandId?.trim() || state.macroStepCommandId || 'tx.project.save';
    const step: MacroStep = {
      id: createId('step'),
      type: 'command',
      commandId: stepCmd,
      enabled: true,
      onError: 'stop',
    };
    const macro: TxMacro = {
      format: TX_MACRO_FORMAT,
      version: TX_MACRO_VERSION,
      id: createId('macro'),
      name: trimmed,
      createdAt: nowIso,
      updatedAt: nowIso,
      appVersion: '0.1.0',
      steps: [step],
    };
    const next = [...state.macros, macro];
    await persistMacros(next);
    ctx.toast.success(ctx.i18n.t('search.macros'), macro.name);
    return macro;
  };

  const addStepToMacro = async (macroId: string, commandId: string): Promise<TxMacro | null> => {
    const target = state.macros.find((m) => m.id === macroId);
    if (!target || !commandId.trim()) return null;
    const nowIso = new Date(ctx.clock.now()).toISOString();
    const nextStep: MacroStep = {
      id: createId('step'),
      type: 'command',
      commandId: commandId.trim(),
      enabled: true,
      onError: 'stop',
    };
    const updated: TxMacro = {
      ...target,
      updatedAt: nowIso,
      steps: [...target.steps, nextStep],
    };
    const next = state.macros.map((m) => (m.id === macroId ? updated : m));
    await persistMacros(next);
    return updated;
  };

  const updateMacroName = async (macroId: string, name: string): Promise<TxMacro | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const target = state.macros.find((m) => m.id === macroId);
    if (!target) return null;
    const updated: TxMacro = {
      ...target,
      name: trimmed,
      updatedAt: new Date(ctx.clock.now()).toISOString(),
    };
    const next = state.macros.map((m) => (m.id === macroId ? updated : m));
    await persistMacros(next);
    return updated;
  };

  const deleteMacro = async (macroId: string): Promise<void> => {
    const next = state.macros.filter((m) => m.id !== macroId);
    if (state.editingMacroId === macroId) {
      state = { ...state, editingMacroId: null };
    }
    await persistMacros(next);
  };

  const runMacroById = async (macroId: string): Promise<MacroRunReport | null> => {
    const macro = state.macros.find((m) => m.id === macroId);
    if (!macro) return null;
    const macroMap = new Map(state.macros.map((m) => [m.id, m]));
    const ac = new AbortController();
    const report = await runMacro(
      macro,
      { source: 'macro', nowMs: ctx.clock.now(), signal: ac.signal },
      {
        signal: ac.signal,
        macros: macroMap,
        onStep: () => {},
        executeStep: async (step) => {
          if (step.type === 'command') {
            if (step.commandId === 'tx.project.save') {
              await ctx.host.call('project.save');
              return { ok: true };
            }
            ctx.bus.emit('com.texther.command.run', {
              commandId: step.commandId,
              ...(step.args ? { args: step.args } : {}),
              source: 'macro',
            });
            return { ok: true };
          }
          if (step.type === 'keystroke') {
            await ctx.helper.keystroke(step.accelerator);
            return { ok: true };
          }
          if (step.type === 'animation') {
            ctx.bus.emit('com.texther.command.run', {
              commandId: `animation.${step.animationId}`,
              args: { direction: step.direction, frames: step.frames, intensity: step.intensity },
              source: 'macro',
            });
            return { ok: true };
          }
          if (step.type === 'tool') {
            ctx.bus.emit('com.texther.command.run', {
              commandId: `tool.${step.toolId}`,
              ...(step.args ? { args: step.args } : {}),
              source: 'macro',
            });
            return { ok: true };
          }
          return { ok: true };
        },
      },
    );
    if (report.ok) {
      ctx.toast.success(macro.name, `${report.completedSteps}/${macro.steps.length}`);
    } else {
      ctx.toast.error(macro.name, `${report.failedSteps} failed`);
    }
    return report;
  };

  const selectDeepLinkTarget = (target: string): string => {
    const preview = buildDeepLinkForTarget(target);
    dispatch({ type: 'setDeepLinkTarget', target, preview });
    return preview;
  };

  const copyDeepLink = async (targetOrToolId?: string): Promise<string> => {
    const target = targetOrToolId ?? state.deepLinkTarget;
    const url = buildDeepLinkForTarget(target);
    dispatch({ type: 'setDeepLinkPreview', url });
    await copyTextToClipboard(url).catch(() => false);
    ctx.toast.success(ctx.i18n.t('common.copied'), url);
    return url;
  };

  const getDeepLinkOptions = (): DeepLinkOption[] => [
    ...ALL_TOOL_IDS.map((id) => ({ value: `tool:${id}`, label: `tool/${id}` })),
    { value: 'action:searchbar', label: 'searchbar' },
    { value: 'action:paste-image', label: 'paste-image' },
    { value: 'timer:start', label: 'timer/start' },
    { value: 'timer:stop', label: 'timer/stop' },
    { value: 'timer:toggle', label: 'timer/toggle' },
  ];

  const getStepCommandOptions = (): { value: string; label: string }[] => [
    ...BUILTIN_PREMIERE_COMMANDS.slice(0, 15).map((c) => ({ value: c.id, label: c.title })),
    ...MCP_KNOWN_COMMANDS.map((c) => ({ value: c.id, label: c.title })),
  ];

  void load().catch(() => {});

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    load,
    filterCommands,
    runCommand,
    saveSearchbarShortcut,
    createMacro,
    addStepToMacro,
    updateMacroName,
    deleteMacro,
    runMacroById,
    selectDeepLinkTarget,
    copyDeepLink,
    getDeepLinkOptions,
    getStepCommandOptions,
    destroy() {
      unsubSettings();
    },
  };
}
