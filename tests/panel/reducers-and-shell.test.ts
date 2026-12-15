// spec: ARCHITECTURE §5, UI_DESIGN §6, MCP_INTEGRATION §4 (Module state reducers, Settings modal, MCP approval modal, keyboard shortcuts, toasts)
// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createMockEventBus } from '../../src/bridge/mock/mock-bus';
import { MockHelper } from '../../src/bridge/mock/mock-helper';
import { MemoryFileSystem } from '../../src/bridge/mock/ppro-dom/fs';
import { MemoryStore } from '../../src/bridge/storage/memory-store';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { ANIMATION_CATALOG } from '../../src/core/animation/catalog/index';
import { createDefaultLayout } from '../../src/core/layout/split';
import { DEFAULT_TAB_ORDER } from '../../src/core/model/ids';
import { createI18n } from '../../src/panel/i18n/index';
import { getRegisteredTabs } from '../../src/panel/modules/registry';
import { createInitialAnimatorState, reduceAnimatorState } from '../../src/panel/modules/animator/state';
import { createInitialCensorState, reduceCensorState } from '../../src/panel/modules/censor/state';
import { createInitialCutSilenceState, reduceCutSilenceState } from '../../src/panel/modules/cut-silence/state';
import { createInitialLibraryState, reduceLibraryState } from '../../src/panel/modules/library/state';
import { createInitialNotesState, reduceNotesState } from '../../src/panel/modules/notes/state';
import { createInitialPasteState, reducePasteState } from '../../src/panel/modules/paste/state';
import { createInitialScannerState, reduceScannerState } from '../../src/panel/modules/scanner/state';
import { createInitialSearchTabState, reduceSearchTabState } from '../../src/panel/modules/search/state';
import { buildPreviewCssTransform } from '../../src/panel/modules/text-animate/preview-css';
import { checkPolishGlyphCoverage, renderCaptionCardPngBytes } from '../../src/panel/modules/text-animate/raster-renderer';
import { createInitialTextAnimateState, reduceTextAnimateState } from '../../src/panel/modules/text-animate/state';
import { createInitialTimerState, reduceTimerState } from '../../src/panel/modules/timer/state';
import { createInitialTrackerState, reduceTrackerState } from '../../src/panel/modules/tracker/state';
import { createInitialTranscribeState, reduceTranscribeState } from '../../src/panel/modules/transcribe/state';
import { createInitialZoomState, reduceZoomState } from '../../src/panel/modules/zoom/state';
import { attachPanelKeyboard } from '../../src/panel/shell/keyboard';
import { promptMcpClientApproval, promptMcpDestructiveConfirm } from '../../src/panel/shell/mcp-approval';
import { buildClaudeCodeSnippet, openSettingsModal } from '../../src/panel/shell/settings-modal';
import { createTabBar } from '../../src/panel/shell/tab-bar';
import { createToastHost } from '../../src/panel/shell/toasts';

describe('All 13 panel module state reducers', () => {
  it('exercises TextAnimate, Transcribe, Tracker, Zoom, and Animator reducers', () => {
    let ta = createInitialTextAnimateState();
    ta = reduceTextAnimateState(ta, { type: 'setSubtool', subtool: 'manual' });
    ta = reduceTextAnimateState(ta, { type: 'setReelsStep', step: 3 });
    ta = reduceTextAnimateState(ta, { type: 'setReelsStyle', styleId: 'clean-white' });
    ta = reduceTextAnimateState(ta, { type: 'setReelsFont', font: 'Inter', hasPolish: true });
    ta = reduceTextAnimateState(ta, { type: 'setReelsRemoveFillers', value: false });
    ta = reduceTextAnimateState(ta, { type: 'setReelsAutoKeywords', value: false });
    ta = reduceTextAnimateState(ta, { type: 'setReelsSafeArea', area: 'tiktok' });
    ta = reduceTextAnimateState(ta, { type: 'setAnimatedWordsPerPage', value: 4 });
    ta = reduceTextAnimateState(ta, { type: 'setManualCategory', category: 'effects' });
    ta = reduceTextAnimateState(ta, { type: 'setManualRecipe', recipeId: ANIMATION_CATALOG[0]!.id });
    ta = reduceTextAnimateState(ta, { type: 'setManualDirection', direction: 'inout' });
    ta = reduceTextAnimateState(ta, { type: 'setManualFrames', frames: 20 });
    ta = reduceTextAnimateState(ta, { type: 'setManualIntensity', intensity: 1.5 });
    expect(ta.manualFrames).toBe(20);

    expect(checkPolishGlyphCoverage('Montserrat')).toBe(true);
    expect(renderCaptionCardPngBytes({ lines: ['Zażółć'], fontFamily: 'Inter', fontSizePx: 48, color: '#fff', strokeColor: '#000', width: 100, height: 100 }).byteLength).toBeGreaterThan(20);
    expect(buildPreviewCssTransform(ANIMATION_CATALOG[0]!, 0.5).transform).toContain('translate');

    let tr = createInitialTranscribeState();
    tr = reduceTranscribeState(tr, { type: 'setModel', model: 'precise' });
    tr = reduceTranscribeState(tr, { type: 'setLanguage', language: 'pl' });
    tr = reduceTranscribeState(tr, { type: 'setRangeMode', rangeMode: 'inout' });
    tr = reduceTranscribeState(tr, { type: 'setGlossary', glossary: 'Texther' });
    tr = reduceTranscribeState(tr, { type: 'selectSet', id: 's1' });
    tr = reduceTranscribeState(tr, { type: 'setDraftEdit', segmentId: 'seg1', text: 'Cześć' });
    tr = reduceTranscribeState(tr, { type: 'setExternalBanner', banner: { revision: 3, byClient: 'claude' } });
    tr = reduceTranscribeState(tr, { type: 'clearDrafts' });
    expect(tr.model).toBe('precise');

    let tk = createInitialTrackerState();
    tk = reduceTrackerState(tk, { type: 'setMode', mode: 'stabilize' });
    tk = reduceTrackerState(tk, { type: 'setPoint', point: [0.3, 0.4] });
    tk = reduceTrackerState(tk, { type: 'setSmoothing', smoothing: 7 });
    tk = reduceTrackerState(tk, { type: 'setMaxZoomPct', maxZoomPct: 140 });
    tk = reduceTrackerState(tk, { type: 'setTrackedFrames', count: 48 });
    expect(tk.trackedFrameCount).toBe(48);

    let zm = createInitialZoomState();
    zm = reduceZoomState(zm, { type: 'setMode', mode: 'infinity' });
    zm = reduceZoomState(zm, { type: 'setBox', box: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } });
    zm = reduceZoomState(zm, { type: 'setDurationFrames', frames: 24 });
    zm = reduceZoomState(zm, { type: 'setAutoSfx', enabled: true });
    zm = reduceZoomState(zm, { type: 'setDirection', direction: 'out' });
    expect(zm.direction).toBe('out');

    let an = createInitialAnimatorState();
    an = reduceAnimatorState(an, { type: 'setSubtab', subtab: 'ramp' });
    an = reduceAnimatorState(an, { type: 'setCurve', curve: [0.2, 0, 0.8, 1] });
    an = reduceAnimatorState(an, { type: 'setDensity', density: 'adaptive' });
    an = reduceAnimatorState(an, { type: 'setRampPreset', preset: 'burst' });
    an = reduceAnimatorState(an, { type: 'setRampIntensity', intensity: 1.4 });
    an = reduceAnimatorState(an, { type: 'setAnchorPreset', preset: 'top-left' });
    an = reduceAnimatorState(an, { type: 'setResetMotion', value: false });
    an = reduceAnimatorState(an, { type: 'setShutterAngle', angle: 270 });
    expect(an.shutterAngle).toBe(270);
  });

  it('exercises Library, Search, CutSilence, Censor, Paste, Timer, Notes, and Scanner reducers', () => {
    let lib = createInitialLibraryState();
    lib = reduceLibraryState(lib, { type: 'setSection', section: 'user' });
    lib = reduceLibraryState(lib, { type: 'setMode', mode: 'edit' });
    lib = reduceLibraryState(lib, { type: 'setQuery', query: 'title' });
    lib = reduceLibraryState(lib, { type: 'setItems', items: [] });
    lib = reduceLibraryState(lib, { type: 'setBulkText', text: 'Hej' });
    lib = reduceLibraryState(lib, { type: 'setBulkFont', font: 'Inter' });
    expect(lib.bulkText).toBe('Hej');

    let sr = createInitialSearchTabState();
    sr = reduceSearchTabState(sr, { type: 'setSubtab', subtab: 'macros' });
    sr = reduceSearchTabState(sr, { type: 'setQuery', query: 'cut' });
    sr = reduceSearchTabState(sr, { type: 'setShortcutSearchbar', value: 'Alt+K' });
    sr = reduceSearchTabState(sr, { type: 'setMacroName', name: 'Batch' });
    sr = reduceSearchTabState(sr, { type: 'setDeepLinkPreview', url: 'texther://v1/tool/zoom' });
    expect(sr.macroName).toBe('Batch');

    let cs = createInitialCutSilenceState();
    cs = reduceCutSilenceState(cs, { type: 'setThresholdDb', value: -40 });
    cs = reduceCutSilenceState(cs, { type: 'setMinSilenceMs', value: 600 });
    cs = reduceCutSilenceState(cs, { type: 'setWorkOnCopy', value: false });
    cs = reduceCutSilenceState(cs, { type: 'setAnalysis', peaks: [0.5], cuts: [], removedSec: 2 });
    expect(cs.removedSec).toBe(2);

    let cn = createInitialCensorState();
    cn = reduceCensorState(cn, { type: 'setLanguage', language: 'en' });
    cn = reduceCensorState(cn, { type: 'setMethod', method: 'cut' });
    cn = reduceCensorState(cn, { type: 'setSound', sound: 'silence' });
    cn = reduceCensorState(cn, { type: 'setHits', hits: [] });
    cn = reduceCensorState(cn, { type: 'toggleHit', index: 0 });
    cn = reduceCensorState(cn, { type: 'toggleHit', index: 0 });
    expect(cn.disabledHitIndices).toEqual([]);

    let ps = createInitialPasteState();
    ps = reducePasteState(ps, { type: 'setFitMode', mode: 'fill' });
    ps = reducePasteState(ps, { type: 'setDurationSec', sec: 8 });
    ps = reducePasteState(ps, { type: 'setSmartPasteWin', value: false });
    ps = reducePasteState(ps, { type: 'setLastPath', path: '/a.png' });
    expect(ps.durationSec).toBe(8);

    let tm = createInitialTimerState();
    tm = reduceTimerState(tm, { type: 'setSubtab', subtab: 'reports' });
    tm = reduceTimerState(tm, { type: 'setStreamerMode', value: true });
    tm = reduceTimerState(tm, { type: 'setLastExportCsv', csv: 'a;b' });
    expect(tm.streamerMode).toBe(true);

    let nt = createInitialNotesState();
    nt = reduceNotesState(nt, { type: 'setFeedbackDraft', text: '0:05 fix' });
    nt = reduceNotesState(nt, { type: 'setNotes', notes: [] });
    nt = reduceNotesState(nt, { type: 'addNotes', items: [] });
    expect(nt.feedbackDraft).toBe('0:05 fix');

    let sc = createInitialScannerState();
    sc = reduceScannerState(sc, { type: 'setFindings', findings: [] });
    sc = reduceScannerState(sc, { type: 'reset' });
    expect(sc.scanned).toBe(false);
  });
});

describe('Panel shell modals, keyboard, and toasts', () => {
  it('opens Settings modal across all sections and builds Claude Code CLI snippets', async () => {
    expect(buildClaudeCodeSnippet('win', 'C:\\ext')).toContain('TextherHelper.exe');
    expect(buildClaudeCodeSnippet('mac', '/ext')).toContain('TextherHelper.app');

    const bus = createMockEventBus(false);
    const store = new MemoryStore();
    const settings = createSettingsStore(store, bus);
    await settings.load();
    const toastHost = createToastHost(bus);
    toastHost.controller.info('Info');
    toastHost.controller.success('Ok', 'Body');
    toastHost.controller.warning('Warn');
    toastHost.controller.error('Err', 'Body', 'Detail');

    const modal = openSettingsModal({
      settings,
      i18n: createI18n('pl'),
      platform: 'win',
      extensionRoot: 'C:\\ext',
      toast: toastHost.controller,
      getApprovedClients: () => ['claude-code'],
      onRevokeClient: async () => {},
      getMcpActivity: () => [
        { id: '1', timestamp: '2026-01-01T00:00:00Z', clientName: 'claude-code', tool: 'edit_captions', summary: 'Edited', ok: true, undoable: true },
      ],
      onUndoMcpEntry: async () => {},
      onResetLayout: () => {},
    });

    const segBtns = [...document.querySelectorAll('.tx-modal .tx-segmented__btn')] as HTMLButtonElement[];
    for (const b of segBtns) b.click();
    modal.close();
    toastHost.destroy();
  });

  it('handles MCP client approval & destructive confirm modals and panel keyboard shortcuts', async () => {
    const i18n = createI18n('pl');
    const p1 = promptMcpClientApproval({ clientName: 'claude-code', clientVersion: '1.0', toolName: 'edit_captions', permissionLevel: 'edit' }, i18n);
    const primaryBtn = document.querySelector('.tx-modal__footer .tx-btn--primary') as HTMLButtonElement;
    primaryBtn.click();
    expect(await p1).toBe('allow-always');

    const p2 = promptMcpDestructiveConfirm({ clientName: 'claude-code', toolName: 'cut_silence', summary: 'Cut' }, i18n);
    const dangerBtn = document.querySelector('.tx-modal__footer .tx-btn--danger') as HTMLButtonElement;
    dangerBtn.click();
    expect(await p2).toBe(true);

    const onOpenSearch = vi.fn();
    const onOpenSettings = vi.fn();
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const onSelectTabIndex = vi.fn();
    const detach = attachPanelKeyboard({ onOpenSearch, onOpenSettings, onUndo, onRedo, onSelectTabIndex });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', ctrlKey: true }));
    detach();
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(1);
    expect(onSelectTabIndex).toHaveBeenCalledWith(1);
  });

  it('checks model availability and downloads/deletes models in Settings -> Models', async () => {
    const bus = createMockEventBus(false);
    const store = new MemoryStore();
    const settings = createSettingsStore(store, bus);
    await settings.load();
    const toastHost = createToastHost(bus);
    const helper = new MockHelper({ latencyMs: 5 });

    const modal = openSettingsModal({
      settings,
      i18n: createI18n('en'),
      platform: 'win',
      extensionRoot: 'C:\\ext',
      toast: toastHost.controller,
      helper,
      paths: {
        dataDir: '/data',
        modelsDir: '/data/models',
        cacheDir: '/data/cache',
        logsDir: '/data/logs',
        extensionRoot: 'C:\\ext',
        projectMediaDir: () => '/data/media',
      },
    });

    // Switch to Models tab
    const navBtns = [...document.querySelectorAll('.tx-settings__nav .tx-segmented__btn')] as HTMLButtonElement[];
    const modelsTabBtn = navBtns.find((b) => b.textContent === 'Models')!;
    modelsTabBtn.click();

    await vi.waitFor(() => {
      const cards = document.querySelectorAll('.tx-model-card');
      expect(cards.length).toBe(3);
    });

    const preciseCard = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-q5_0"]')!;
    expect(preciseCard.textContent).toContain('Not installed');

    // Download missing Precise model
    const downloadBtn = preciseCard.querySelector('.tx-btn--primary') as HTMLButtonElement;
    expect(downloadBtn).toBeTruthy();
    downloadBtn.click();

    await vi.waitFor(() => {
      const updated = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-q5_0"]')!;
      expect(updated.textContent).toContain('Installed');
    });

    // Delete it back (confirm destructive action modal per M8)
    const updatedPrecise = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-q5_0"]')!;
    const deleteBtn = updatedPrecise.querySelector('.tx-icon-btn') as HTMLButtonElement;
    expect(deleteBtn).toBeTruthy();
    deleteBtn.click();

    const confirmDeleteBtn = document.querySelector('.tx-modal__footer .tx-btn--danger') as HTMLButtonElement;
    expect(confirmDeleteBtn).toBeTruthy();
    confirmDeleteBtn.click();

    await vi.waitFor(() => {
      const afterDelete = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-q5_0"]')!;
      expect(afterDelete.textContent).toContain('Not installed');
    });

    // Double-click Download starts only one job (H3), closing & reopening rehydrates it (H2), and Cancel cancels it
    helper.setLatency(60);
    const dlSpy = vi.spyOn(helper, 'downloadModel');
    const preciseAfterDelete = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-q5_0"]')!;
    const dlBtn = preciseAfterDelete.querySelector('.tx-btn--primary') as HTMLButtonElement;
    dlBtn.click();
    dlBtn.click();
    expect(dlSpy).toHaveBeenCalledTimes(1);

    // Close modal mid-download and reopen -> should still show active download with Cancel
    modal.close();
    const reopened = openSettingsModal({
      settings,
      i18n: createI18n('en'),
      platform: 'win',
      extensionRoot: 'C:\\ext',
      toast: toastHost.controller,
      helper,
    });
    const reopenedModelsBtn = [...document.querySelectorAll('.tx-settings__nav .tx-segmented__btn')].find(
      (b) => b.textContent === 'Models',
    ) as HTMLButtonElement;
    reopenedModelsBtn.click();

    await vi.waitFor(() => {
      const card = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-q5_0"]')!;
      expect(card.querySelector('.tx-progress')).toBeTruthy();
    });

    const cancelDlBtn = document.querySelector(
      '.tx-model-card[data-model-id="whisper-large-v3-q5_0"] .tx-btn--ghost',
    ) as HTMLButtonElement;
    expect(cancelDlBtn).toBeTruthy();
    cancelDlBtn.click();

    await vi.waitFor(() => {
      const card = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-q5_0"]')!;
      expect(card.textContent).toContain('Not installed');
    });

    reopened.close();

    // When helper is stopped, show helper notice + local disk scan fallback with fs
    helper.stop();
    const memFs = new MemoryFileSystem();
    memFs.writeTextSync('/data/models/ggml-large-v3-turbo-q5_0.bin', 'mock-model-bytes');
    const modalStopped = openSettingsModal({
      settings,
      i18n: createI18n('pl'),
      platform: 'win',
      extensionRoot: 'C:\\ext',
      toast: toastHost.controller,
      helper,
      fs: memFs,
      paths: {
        dataDir: '/data',
        modelsDir: '/data/models',
        cacheDir: '/data/cache',
        logsDir: '/data/logs',
        extensionRoot: 'C:\\ext',
        projectMediaDir: () => '/data/media',
      },
    });
    const plModelsTab = [...document.querySelectorAll('.tx-settings__nav .tx-segmented__btn')].find(
      (b) => b.textContent === 'Modele',
    ) as HTMLButtonElement;
    plModelsTab.click();

    await vi.waitFor(() => {
      expect(document.querySelector('.tx-notice--helper')).toBeTruthy();
      expect(document.querySelectorAll('.tx-model-card').length).toBe(3);
      const fastCard = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-turbo-q5_0"]')!;
      expect(fastCard.textContent).toContain('Zainstalowany');
      const missingCard = document.querySelector('.tx-model-card[data-model-id="whisper-large-v3-q5_0"]')!;
      expect(missingCard.textContent).toContain('Brak');
    });

    modalStopped.close();
    toastHost.destroy();
  });

  it('shows right scroll arrow on overflow and toggles left/right arrows as tab bar scrolls', () => {
    const tabs = getRegisteredTabs();
    const layout = createDefaultLayout(DEFAULT_TAB_ORDER);
    const bar = createTabBar({
      tabs,
      layout,
      i18n: createI18n('en'),
      onSelectTab: () => {},
      onReorderTab: () => {},
      onStartDragTab: () => {},
      onEndDragTab: () => {},
      onOpenSearch: () => {},
      onOpenSettings: () => {},
    });
    document.body.appendChild(bar.el);

    const track = bar.el.querySelector('.tx-tabbar__track') as HTMLElement;
    const scroller = bar.el.querySelector('.tx-tabbar__scroller') as HTMLElement;
    const leftBtn = bar.el.querySelector('.tx-tabbar__scroll-btn--left') as HTMLButtonElement;
    const rightBtn = bar.el.querySelector('.tx-tabbar__scroll-btn--right') as HTMLButtonElement;

    let scrollLeftVal = 0;
    let clientWidthVal = 300;
    let scrollWidthVal = 900;
    let trackWidthVal = 300;

    Object.defineProperty(track, 'clientWidth', { configurable: true, get: () => trackWidthVal });
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, get: () => clientWidthVal });
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, get: () => scrollWidthVal });
    Object.defineProperty(scroller, 'scrollLeft', {
      configurable: true,
      get: () => scrollLeftVal,
      set: (v: number) => {
        scrollLeftVal = v;
      },
    });
    scroller.scrollTo = ((arg: ScrollToOptions | number) => {
      scrollLeftVal = typeof arg === 'number' ? arg : (arg.left ?? 0);
    }) as typeof scroller.scrollTo;

    // At left edge with overflow -> right arrow visible, left arrow hidden
    bar.syncScroll();
    expect(leftBtn.hidden).toBe(true);
    expect(rightBtn.hidden).toBe(false);

    // Click right arrow -> scrolls right, both arrows visible in middle
    rightBtn.click();
    expect(scrollLeftVal).toBeGreaterThan(0);
    expect(leftBtn.hidden).toBe(false);
    expect(rightBtn.hidden).toBe(false);

    // Scroll to max right -> left arrow visible, right arrow hidden
    scrollLeftVal = 600;
    scroller.dispatchEvent(new Event('scroll'));
    expect(leftBtn.hidden).toBe(false);
    expect(rightBtn.hidden).toBe(true);

    // Click left arrow -> scrolls back left
    leftBtn.click();
    expect(scrollLeftVal).toBeLessThan(600);
    expect(rightBtn.hidden).toBe(false);

    // Updating layout preserves scrollLeft and calls scrollIntoView when focused tab changes (M6/M7)
    const savedScroll = scrollLeftVal;
    const scrollIntoViewSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    const nextLayout = {
      ...layout,
      panes: layout.panes.map((p, idx) => (idx === 0 ? { ...p, tab: 'animator' as const } : p)),
    };
    bar.update(nextLayout, createI18n('en'));
    expect(scrollLeftVal).toBe(savedScroll);
    expect(scrollIntoViewSpy).toHaveBeenCalled();

    // Wide viewport where all tabs fit -> both arrows hidden
    trackWidthVal = 1000;
    clientWidthVal = 1000;
    scrollWidthVal = 900;
    scrollLeftVal = 0;
    bar.syncScroll();
    expect(leftBtn.hidden).toBe(true);
    expect(rightBtn.hidden).toBe(true);

    bar.destroy();
    bar.el.remove();
  });

  it('re-renders open Settings modal on ui.language change, uses distinct uiConfirmDestructive key, and updates MCP lists via bus', async () => {
    const bus = createMockEventBus(false);
    const store = new MemoryStore();
    const settings = createSettingsStore(store, bus);
    await settings.load();
    const toastHost = createToastHost(bus);

    let clients: string[] = [];
    let entries = [] as Array<{
      id: string;
      timestamp: string;
      clientName: string;
      tool: string;
      summary: string;
      ok: boolean;
      undoable: boolean;
    }>;

    const modal = openSettingsModal({
      settings,
      i18n: createI18n('en'),
      platform: 'win',
      extensionRoot: 'C:\\ext',
      toast: toastHost.controller,
      bus,
      getApprovedClients: () => clients,
      getMcpActivity: () => entries,
    });

    // General tab uses distinct settings.uiConfirmDestructive label
    const modalEl = document.querySelector('.tx-modal')!;
    expect(modalEl.querySelector('.tx-modal__header .tx-title')?.textContent).toBe('Settings');
    expect(modalEl.textContent).toContain('Confirm before destructive actions');

    // Switching ui.language to Polish live-updates header, nav tabs, body, and footer
    await settings.set('ui.language', 'pl');
    expect(modalEl.querySelector('.tx-modal__header .tx-title')?.textContent).toBe('Ustawienia');
    expect(modalEl.textContent).toContain('Pytaj przed operacjami destrukcyjnymi');
    expect(modalEl.querySelector('.tx-modal__footer .tx-btn--primary')?.textContent).toBe('Zamknij');

    // Switch to AI & MCP tab (localized nav button)
    const mcpBtn = [...modalEl.querySelectorAll('.tx-settings__nav .tx-segmented__btn')].find(
      (b) => b.textContent?.includes('MCP'),
    ) as HTMLButtonElement;
    mcpBtn.click();
    expect(modalEl.textContent).not.toContain('claude-code');

    // Emit MCP bus updates while Settings modal is open -> re-renders live
    clients = ['claude-code'];
    bus.emit('com.texther.mcp.clients.changed', { clients });
    expect(modalEl.textContent).toContain('claude-code');

    entries = [
      {
        id: 'act-1',
        timestamp: '2026-01-01T00:00:00Z',
        clientName: 'claude-code',
        tool: 'edit_captions',
        summary: 'Fixed typo',
        ok: true,
        undoable: true,
      },
    ];
    bus.emit('com.texther.mcp.activity.changed', { entries });
    expect(modalEl.textContent).toContain('edit_captions');
    expect(modalEl.textContent).toContain('Fixed typo');

    modal.close();
    toastHost.destroy();
  });
});
