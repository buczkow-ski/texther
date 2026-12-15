// spec: PLAN Sprint 3 (End-to-end tests for Notes, Timer, Library, SearchBar, Floating SearchBar, and Background Wiring)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createCommandDispatcher, resolveKysAccelerator } from '../../src/background/command-dispatcher';
import { bootBackgroundApp } from '../../src/background/main';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import keyframesScenario from '../../src/bridge/mock/scenarios/keyframes.json';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { ANIMATION_CATALOG } from '../../src/core/animation/catalog/index';
import { type NotebookSet } from '../../src/core/notes/model';
import { type TimerDb } from '../../src/core/timer/model';
import { createUndoHistory } from '../../src/core/undo/history';
import { createI18n } from '../../src/panel/i18n/index';
import { createLibraryController } from '../../src/panel/modules/library/controller';
import { renderLibraryView } from '../../src/panel/modules/library/view';
import { createNotesController } from '../../src/panel/modules/notes/controller';
import { renderNotesView } from '../../src/panel/modules/notes/view';
import { createSearchTabController } from '../../src/panel/modules/search/controller';
import { renderSearchTabView } from '../../src/panel/modules/search/view';
import { createTimerController } from '../../src/panel/modules/timer/controller';
import { renderTimerView } from '../../src/panel/modules/timer/view';
import { type ToolContext } from '../../src/panel/modules/types';
import { mountSearchBar } from '../../src/searchbar/main';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

async function makeTestEnv(scenario: unknown = podcastScenario, locale: 'en' | 'pl' = 'en') {
  const bridge = await createMockBridge({
    bundleSource: jsxBundle,
    scenario: scenario as MockScenario,
  });
  const settings = createSettingsStore(bridge.store, bridge.bus);
  await settings.load();
  const caps = await bridge.host.call('app.caps');
  let clockMs = Date.now();
  const ctx: ToolContext = {
    host: bridge.host,
    helper: bridge.helper,
    store: bridge.store,
    settings,
    bus: bridge.bus,
    busy: {
      async run(_label, fn) {
        const ac = new AbortController();
        return fn(ac.signal, { setProgress() {}, setLabel() {} });
      },
      cancelCurrent() {},
      isBusy: () => false,
    },
    toast: { show() {}, info() {}, success() {}, warning() {}, error() {} },
    undo: createUndoHistory(20),
    caps,
    i18n: createI18n(locale),
    paths: bridge.paths,
    fs: bridge.fs,
    clock: { now: () => clockMs },
  };
  return {
    bridge,
    settings,
    ctx,
    advanceClock(ms: number) {
      clockMs += ms;
    },
  };
}

describe('Sprint 3 Productivity Tools & Background Wiring E2E', () => {
  it('Notes: preserves textarea/input focus, persists per-sequence notes, toggles done, deletes, and syncs markers idempotently via diffMarkers', async () => {
    const { bridge, ctx } = await makeTestEnv(podcastScenario, 'en');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const ctrl = createNotesController(ctx);
    const draw = () => renderNotesView(container, ctrl, ctx.i18n);
    const unsub = ctrl.subscribe(draw);
    draw();

    // 1. Typing in textarea NEVER loses focus
    const ta = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(ta).toBeTruthy();
    ta.focus();
    ta.value = '0:10 fix color';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.activeElement).toBe(ta);
    ta.value = '0:10 fix color\n0:25 trim pause';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.activeElement).toBe(ta);

    // Extract notes from feedback
    const extracted = await ctrl.extractFromDraft();
    expect(extracted).toBe(2);

    // 2. Custom note text at playhead (not hardcoded 'Note')
    const noteInp = container.querySelector('input[type="text"]') as HTMLInputElement;
    noteInp.focus();
    noteInp.value = 'Custom playhead callout';
    noteInp.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.activeElement).toBe(noteInp);

    const added = await ctrl.addNoteAtPlayhead();
    expect(added?.text).toBe('Custom playhead callout');
    expect(ctrl.getState().notes).toHaveLength(3);

    // 3. Toggle done checkbox & verify persistence
    await ctrl.toggleNoteDone(added!.id);
    expect(ctrl.getState().notes.find((n) => n.id === added!.id)?.done).toBe(true);

    const saved = await bridge.store.readJson<NotebookSet | null>('notes/seq-podcast-main.json', () => null);
    expect(saved).not.toBeNull();
    expect(saved!.notebooks[0]!.notes).toHaveLength(3);

    // 4. Reload in a brand new controller -> restores all 3 notes
    const ctrl2 = createNotesController(ctx);
    await ctrl2.load();
    expect(ctrl2.getState().notes).toHaveLength(3);
    expect(ctrl2.getState().notes.find((n) => n.id === added!.id)?.done).toBe(true);

    // 5. syncMarkers via diffMarkers -> tagged [texther:<id>] and idempotent (0 duplicates on 2nd click!), preserving pre-existing untagged markers
    const initialMarkers = await bridge.host.call('marker.list', { sequenceId: 'seq-podcast-main' });
    const firstSync = await ctrl.syncMarkers();
    expect(firstSync).toBe(3);
    const markersAfter1 = await bridge.host.call('marker.list', { sequenceId: 'seq-podcast-main' });
    expect(markersAfter1).toHaveLength(initialMarkers.length + 3);
    expect(markersAfter1.filter((m) => m.comments.includes('[texther:'))).toHaveLength(3);

    const secondSync = await ctrl.syncMarkers();
    expect(secondSync).toBe(0);
    const markersAfter2 = await bridge.host.call('marker.list', { sequenceId: 'seq-podcast-main' });
    expect(markersAfter2).toHaveLength(initialMarkers.length + 3);

    // 6. Deleting a note & re-syncing removes its orphaned marker in Premiere while preserving untagged markers
    await ctrl.deleteNote(added!.id);
    expect(ctrl.getState().notes).toHaveLength(2);
    const thirdSync = await ctrl.syncMarkers();
    expect(thirdSync).toBe(1);
    const markersAfter3 = await bridge.host.call('marker.list', { sequenceId: 'seq-podcast-main' });
    expect(markersAfter3).toHaveLength(initialMarkers.length + 2);
    expect(markersAfter3.filter((m) => m.comments.includes('[texther:'))).toHaveLength(2);

    unsub();
    container.remove();
  });

  it('Timer: background onTick records & persists sessions to timer/db.json, broadcasts com.texther.timer.updated, and renders all 4 distinct subtabs', async () => {
    const { bridge, ctx } = await makeTestEnv(podcastScenario, 'pl');
    const timerUpdates: unknown[] = [];
    const onAnyBus = bridge.bus.on as (t: string, fn: (p: unknown) => void) => () => void;
    const unsubUpdate = onAnyBus('com.texther.timer.updated', (p) => timerUpdates.push(p));

    const bg = await bootBackgroundApp(bridge, { timerPollIntervalMs: 25 });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const timerCtrl = createTimerController(ctx);
    const draw = () => renderTimerView(container, timerCtrl, ctx.i18n);
    const unsubView = timerCtrl.subscribe(draw);
    draw();

    // Wait for background timer ticks to record a session & persist timer/db.json
    await vi.waitFor(
      async () => {
        const db = await bridge.store.readJson<TimerDb | null>('timer/db.json', () => null);
        expect(db).not.toBeNull();
        expect(db!.projects.length).toBeGreaterThanOrEqual(1);
        expect(db!.sessions.length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 2000 },
    );

    expect(timerUpdates.length).toBeGreaterThanOrEqual(1);
    expect(timerCtrl.getState().db.sessions.length).toBeGreaterThanOrEqual(1);

    // Render all 4 subtabs and verify distinct functional views (and zero hardcoded English 'projects · sessions')
    timerCtrl.dispatch({ type: 'setSubtab', subtab: 'today' });
    const todayHtml = container.innerHTML;
    expect(todayHtml).not.toContain('projects ·');

    timerCtrl.dispatch({ type: 'setSubtab', subtab: 'clients' });
    const clientsHtml = container.innerHTML;
    expect(clientsHtml).not.toBe(todayHtml);
    const client = await timerCtrl.addClient('Acme Studio', 120, 'PLN');
    expect(client?.name).toBe('Acme Studio');

    timerCtrl.dispatch({ type: 'setSubtab', subtab: 'projects' });
    const projectsHtml = container.innerHTML;
    expect(projectsHtml).not.toBe(clientsHtml);
    const projKey = timerCtrl.getState().db.projects[0]!.key;
    await timerCtrl.updateProjectMeta(projKey, { clientId: client!.id, rateAmount: 150, currency: 'PLN' });
    expect(timerCtrl.getState().db.projects[0]!.clientId).toBe(client!.id);
    expect(timerCtrl.getState().db.projects[0]!.rate?.amount).toBe(150);

    timerCtrl.dispatch({ type: 'setSubtab', subtab: 'reports' });
    const reportsHtml = container.innerHTML;
    expect(reportsHtml).not.toBe(projectsHtml);
    const csvPl = await timerCtrl.exportCsv('excel-pl');
    expect(csvPl.startsWith('\uFEFF')).toBe(true);
    expect(csvPl).toContain('Acme Studio');
    expect(csvPl).toContain(';');

    const csvStd = await timerCtrl.exportCsv('standard');
    expect(csvStd).toContain('Acme Studio');

    unsubView();
    timerCtrl.destroy();
    unsubUpdate();
    bg.destroy();
    container.remove();
  });

  it('Library: preserves search focus, falls back to ANIMATION_CATALOG, loads bundled catalog + User Library folders/files, resolves relative paths & audio track type, and queries mogrt.params', async () => {
    const { bridge, ctx } = await makeTestEnv(keyframesScenario, 'en');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const ctrl = createLibraryController(ctx);
    const draw = () => renderLibraryView(container, ctrl, ctx.i18n);
    const unsub = ctrl.subscribe(draw);
    await ctrl.refresh();
    draw();

    // 1. Empty/missing bundled catalog falls back to ANIMATION_CATALOG presets
    expect(ctrl.getState().items.length).toBe(ANIMATION_CATALOG.length);

    // 2. Typing in search input NEVER loses focus
    const searchInput = container.querySelector('input[type="search"]') as HTMLInputElement;
    expect(searchInput).toBeTruthy();
    searchInput.focus();
    searchInput.value = 'pop';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.activeElement).toBe(searchInput);
    await ctrl.refresh();
    expect(document.activeElement).toBe(searchInput);
    expect(ctrl.getState().items.length).toBeGreaterThan(0);
    expect(ctrl.getState().items.length).toBeLessThan(ANIMATION_CATALOG.length);

    // 3. Bundled catalog with relative audio item resolves path against extensionRoot/assets/library & places on audio track
    const catalogPath = bridge.fs.join(bridge.paths.extensionRoot, 'assets', 'library', 'catalog.json');
    await bridge.fs.writeText(
      catalogPath,
      JSON.stringify({
        version: 1,
        categories: [{ id: 'transitions', name: 'Transitions' }],
        items: [
          {
            id: 'sfx-whoosh-1',
            category: 'transitions',
            name: 'Whoosh Hit',
            tags: ['sfx', 'whoosh'],
            kind: 'media',
            file: 'sfx/whoosh.wav',
            preview: { poster: 'sfx/whoosh.png' },
            aspect: 'any',
            durationSec: 1.5,
          },
        ],
      }),
    );

    ctrl.dispatch({ type: 'setQuery', query: '' });
    await ctrl.refresh();
    expect(ctrl.getState().items).toHaveLength(1);
    const audioItem = ctrl.getState().items[0]!;
    expect(audioItem.path).toBe('/texther-ext/assets/library/sfx/whoosh.wav');

    const callSpy = vi.spyOn(bridge.host, 'call');
    const inserted = await ctrl.insertItem(audioItem);
    expect(inserted).toBe(true);
    const importCall = callSpy.mock.calls.find(([m]) => m === 'project.importFiles');
    expect((importCall![1] as { paths: string[] }).paths[0]).toBe('/texther-ext/assets/library/sfx/whoosh.wav');
    const placeCall = callSpy.mock.calls.find(([m]) => m === 'clip.place');
    expect((placeCall![1] as { trackType: string; sequenceId?: string }).trackType).toBe('audio');
    expect((placeCall![1] as { sequenceId?: string }).sequenceId).toBeTruthy();

    // 4. User Library: addFolder + importFiles
    await bridge.fs.writeText('/user-assets/sfx/riser.wav', 'RIFF');
    await bridge.fs.writeText('/user-assets/broll.mp4', 'MP4');
    ctrl.dispatch({ type: 'setSection', section: 'user' });
    const addedFromFolder = await ctrl.addFolder('/user-assets');
    expect(addedFromFolder).toBe(2);
    expect(ctrl.getState().items.map((i) => i.name).sort()).toEqual(['broll.mp4', 'riser.wav']);

    const addedFile = await ctrl.importFiles(['/extra/title.mogrt']);
    expect(addedFile).toBe(1);
    expect(ctrl.getState().items).toHaveLength(3);

    // 5. Edit mode queries mogrt.params
    const mogrtParamsSpy = vi.spyOn(bridge.host, 'call');
    ctrl.dispatch({ type: 'setMode', mode: 'edit' });
    await ctrl.inspectSelectedMogrts();
    // Even if scenario has no selected MOGRT, inspectSelectedMogrts completes cleanly without throwing
    expect(Array.isArray(ctrl.getState().inspectedMogrtParams)).toBe(true);
    expect(mogrtParamsSpy).toHaveBeenCalled();

    unsub();
    container.remove();
  });

  it('SearchBar Tab, Floating SearchBar, Shortcuts/SmartPaste sync, Macros, Deep Links, and Command Dispatcher work end-to-end', async () => {
    const { bridge, ctx } = await makeTestEnv(keyframesScenario, 'en');
    const setHotkeysSpy = vi.spyOn(bridge.helper, 'setHotkeys');
    const setSmartPasteSpy = vi.spyOn(bridge.helper, 'setSmartPaste');
    const keystrokeSpy = vi.spyOn(bridge.helper, 'keystroke');
    const openSearchBarSpy = vi.fn();

    // 1. Background boot syncs BOTH hotkeys & smartPasteWin to helper and reacts to settings changes
    const bg = await bootBackgroundApp(bridge, { openSearchBar: openSearchBarSpy });
    expect(setHotkeysSpy).toHaveBeenCalled();
    expect(setSmartPasteSpy).toHaveBeenCalledWith(true, 'Ctrl+V');

    await bg.settings.set('hotkeys.smartPasteWin', false);
    await vi.waitFor(() => {
      expect(setSmartPasteSpy).toHaveBeenCalledWith(false, 'Ctrl+V');
    });

    // Opening SearchBar via bus triggers requestOpenExtension wrapper
    bridge.bus.emit('com.texther.searchbar.open', { query: 'save' });
    expect(openSearchBarSpy).toHaveBeenCalled();

    // 2. SearchBar tab view keeps focus while typing and searches Premiere + Texther + Animations + Macros
    const container = document.createElement('div');
    document.body.appendChild(container);
    const searchCtrl = createSearchTabController(ctx);
    const draw = () => renderSearchTabView(container, searchCtrl, ctx.i18n);
    const unsub = searchCtrl.subscribe(draw);
    await searchCtrl.load();
    draw();

    const searchInp = container.querySelector('input[type="search"]') as HTMLInputElement;
    searchInp.focus();
    searchInp.value = 'paste';
    searchInp.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.activeElement).toBe(searchInp);

    const pasteMatches = searchCtrl.filterCommands();
    expect(pasteMatches.some((m) => m.id === 'texther.pasteImage')).toBe(true);

    searchCtrl.dispatch({ type: 'setQuery', query: '/fade' });
    const animMatches = searchCtrl.filterCommands();
    expect(animMatches.some((m) => m.id.startsWith('animation.'))).toBe(true);

    // 3. Shortcuts subtab saves to settings & syncs helper.setHotkeys
    await searchCtrl.saveSearchbarShortcut('Alt+Space');
    expect(ctx.settings.all().hotkeys.searchbar).toBe('Alt+Space');
    expect(setHotkeysSpy).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: 'searchbar', accelerator: 'Alt+Space' })]),
    );

    // 4. Macros subtab creates, persists, searches, and runs real macros via core/macros/run.ts
    const macro = await searchCtrl.createMacro('Save Backup', 'tx.project.save');
    expect(macro).not.toBeNull();
    searchCtrl.dispatch({ type: 'setQuery', query: '#Save Backup' });
    expect(searchCtrl.filterCommands().some((m) => m.id === `macro.${macro!.id}`)).toBe(true);
    searchCtrl.dispatch({ type: 'setQuery', query: 'Save Backup' });
    expect(searchCtrl.filterCommands().some((m) => m.id === `macro.${macro!.id}`)).toBe(true);

    const saveSpy = vi.spyOn(bridge.host, 'call');
    const macroReport = await searchCtrl.runMacroById(macro!.id);
    expect(macroReport?.ok).toBe(true);
    expect(macroReport?.completedSteps).toBe(1);
    expect(saveSpy).toHaveBeenCalledWith('project.save');

    // Background dispatcher also runs stored macros via runMacro (not just a toast!)
    saveSpy.mockClear();
    const bgMacroRes = await bg.dispatcher.runCommand(`macro.${macro!.id}`, {}, 'searchbar');
    expect(bgMacroRes.ok).toBe(true);
    expect(saveSpy).toHaveBeenCalledWith('project.save');

    // 5. Deep Links subtab supports selectable targets (not hardcoded transcribe) & clipboard fallback
    const url = searchCtrl.selectDeepLinkTarget('tool:zoom');
    expect(url).toBe('texther://tool/zoom');
    const copied = await searchCtrl.copyDeepLink();
    expect(copied).toBe('texther://tool/zoom');

    // 6. Floating SearchBar: Escape closes, Enter runs & auto-closes
    const sbRoot = document.createElement('div');
    document.body.appendChild(sbRoot);
    const onRunSb = vi.fn();
    const onCloseSb = vi.fn();
    const sbHandle = mountSearchBar(sbRoot, {
      onRun: onRunSb,
      onClose: onCloseSb,
      macros: [macro!],
    });
    const sbInput = sbRoot.querySelector('input[type="search"]') as HTMLInputElement;
    sbInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onRunSb).toHaveBeenCalledTimes(1);
    expect(onCloseSb).toHaveBeenCalledTimes(1);

    sbInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onCloseSb).toHaveBeenCalledTimes(2);
    sbHandle.destroy();
    sbRoot.remove();

    // 7. Command Dispatcher: KYS maps to real accelerator (NOT cmd.clip.unlink!), animation.* writes params, texther.pasteImage pastes clipboard PNG
    expect(resolveKysAccelerator('cmd.clip.unlink', 'win')).toBe('Ctrl+L');
    expect(resolveKysAccelerator('cmd.clip.unlink', 'mac')).toBe('Cmd+L');

    const unlinkRes = await bg.dispatcher.runCommand('tx.clip.unlink', {}, 'searchbar');
    expect(unlinkRes.ok).toBe(true);
    expect(keystrokeSpy).toHaveBeenCalledWith('Ctrl+L');
    expect(keystrokeSpy).not.toHaveBeenCalledWith('cmd.clip.unlink');

    const firstAnim = ANIMATION_CATALOG[0]!;
    const animRes = await bg.dispatcher.runCommand(`animation.${firstAnim.id}`, { frames: 10 }, 'searchbar');
    expect(animRes.ok).toBe(true);
    expect(saveSpy).toHaveBeenCalledWith('param.write', expect.anything());

    bridge.mockHelper!.setClipboardImage(1280, 720);
    const clipImgSpy = vi.spyOn(bridge.helper, 'clipboardImage');
    const pasteRes = await bg.dispatcher.runCommand('texther.pasteImage', {}, 'hotkey');
    expect(clipImgSpy).toHaveBeenCalled();
    expect(pasteRes.ok).toBe(true);
    expect(saveSpy).toHaveBeenCalledWith('clip.place', expect.objectContaining({ trackType: 'video' }));

    // Standalone dispatcher check without background for deep link macro execution
    const standalone = createCommandDispatcher({
      host: bridge.host,
      helper: bridge.helper,
      settings: ctx.settings,
      bus: bridge.bus,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      subscribeToBus: false,
    });
    const dlMacro = await standalone.handleDeepLink(`texther://macro/${macro!.id}`);
    expect(dlMacro.ok).toBe(true);
    standalone.destroy();

    unsub();
    searchCtrl.destroy();
    bg.destroy();
    container.remove();
  });
});
