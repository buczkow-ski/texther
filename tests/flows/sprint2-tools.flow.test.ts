// spec: PLAN Phase 4-11, Sprint 2 (End-to-end flows for Cut Silence, Auto Censor, Paste Image, Scanner)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { type ComponentInfo, type HostCapabilities, type ParamWriteOp } from '../../src/bridge/host-types';
import { createMockBridge } from '../../src/bridge/index';
import { type MockHelper } from '../../src/bridge/mock/mock-helper';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import qaScenario from '../../src/bridge/mock/scenarios/qa-problems.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { type TranscriptJson } from '../../src/core/transcript/schema';
import { createUndoHistory } from '../../src/core/undo/history';
import { createI18n } from '../../src/panel/i18n/index';
import { createCensorController } from '../../src/panel/modules/censor/controller';
import { renderCensorView } from '../../src/panel/modules/censor/view';
import { createCutSilenceController } from '../../src/panel/modules/cut-silence/controller';
import { renderCutSilenceView } from '../../src/panel/modules/cut-silence/view';
import { createPasteController } from '../../src/panel/modules/paste/controller';
import { renderPasteView } from '../../src/panel/modules/paste/view';
import { createScannerController } from '../../src/panel/modules/scanner/controller';
import { renderScannerView } from '../../src/panel/modules/scanner/view';
import { type ToolContext } from '../../src/panel/modules/types';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

interface TestHarness {
  ctx: ToolContext;
  helper: MockHelper;
  warnings: { title: string; body?: string | undefined }[];
  successes: { title: string; body?: string | undefined }[];
  hostCalls: { method: string; args: unknown[] }[];
  progressEvents: { progress: number; stage?: string | undefined }[];
  abortCurrent: () => void;
}

async function makeHarness(
  scenario: unknown,
  opts?: { locale?: 'en' | 'pl'; capsOverride?: Partial<HostCapabilities> },
): Promise<TestHarness> {
  const bridge = await createMockBridge({
    bundleSource: jsxBundle,
    scenario: scenario as MockScenario,
  });
  const settings = createSettingsStore(bridge.store, bridge.bus);
  await settings.load();
  const baseCaps = await bridge.host.call('app.caps');
  const caps: HostCapabilities = { ...baseCaps, ...opts?.capsOverride };

  const warnings: { title: string; body?: string | undefined }[] = [];
  const successes: { title: string; body?: string | undefined }[] = [];
  const hostCalls: { method: string; args: unknown[] }[] = [];
  const progressEvents: { progress: number; stage?: string | undefined }[] = [];
  let activeAc: AbortController | null = null;
  let now = 1_700_000_000_000;

  const origCall = bridge.host.call.bind(bridge.host);
  const host: ToolContext['host'] = {
    call(method, ...args) {
      hostCalls.push({ method, args });
      return (origCall as (m: string, ...a: unknown[]) => Promise<unknown>)(method, ...args) as never;
    },
  };

  const ctx: ToolContext = {
    host,
    helper: bridge.helper,
    store: bridge.store,
    settings,
    bus: bridge.bus,
    busy: {
      async run(_label, fn) {
        activeAc = new AbortController();
        try {
          return await fn(activeAc.signal, {
            setProgress(progress, stage) {
              progressEvents.push({ progress, stage });
            },
            setLabel() {},
          });
        } finally {
          activeAc = null;
        }
      },
      cancelCurrent() {
        activeAc?.abort();
      },
      isBusy: () => activeAc !== null,
    },
    toast: {
      show() {},
      info() {},
      success(title, body) {
        successes.push({ title, body });
      },
      warning(title, body) {
        warnings.push({ title, body });
      },
      error() {},
    },
    undo: createUndoHistory(20),
    caps,
    i18n: createI18n(opts?.locale ?? 'en'),
    paths: bridge.paths,
    fs: bridge.fs,
    clock: {
      now: () => {
        now += 1000;
        return now;
      },
    },
  };

  return {
    ctx,
    helper: bridge.helper as MockHelper,
    warnings,
    successes,
    hostCalls,
    progressEvents,
    abortCurrent: () => activeAc?.abort(),
  };
}

function makeTranscript(sequenceId: string, words: { text: string; start: number; end: number }[]): TranscriptJson {
  const startSec = words[0]?.start ?? 0;
  const endSec = words[words.length - 1]?.end ?? 1;
  return {
    format: 'texther.transcript',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    engine: {
      name: 'whisper.cpp',
      version: '1.7.0',
      model: 'fast',
      vad: 'silero-v5.1.2',
      backend: 'cpu',
    },
    language: 'pl',
    task: 'transcribe',
    source: {
      kind: 'sequence',
      sequenceId,
      sequenceName: 'Main Podcast Edit',
      projectKey: '/projects/Podcast_Ep42.prproj',
      range: { startSec: 0, endSec: Math.max(endSec, 20) },
      tracks: [0, 1],
      frameRate: { fps: 25, dropFrame: false },
    },
    durationSec: Math.max(endSec, 20),
    segments: [
      {
        i: 0,
        start: startSec,
        end: endSec,
        text: words.map((w) => w.text).join(' '),
        firstWord: 0,
        lastWord: Math.max(0, words.length - 1),
      },
    ],
    words: words.map((w, i) => ({ i, text: w.text, start: w.start, end: w.end, p: 0.95, seg: 0 })),
  };
}

describe('Sprint 2 tools end-to-end flows', () => {
  it('Cut Silence: ensures helper ready, reports progress, renders minSilenceMs + waveform regions, opens cloned sequence on workOnCopy', async () => {
    const h = await makeHarness(podcastScenario, { locale: 'en' });
    h.helper.stop();
    const startSpy = vi.spyOn(h.helper, 'start');

    const ctrl = createCutSilenceController(h.ctx);
    ctrl.dispatch({ type: 'setMinSilenceMs', value: 300 });
    expect(ctrl.getState().minSilenceMs).toBe(300);

    const cutsFound = await ctrl.analyze();
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(cutsFound).toBeGreaterThan(0);
    expect(h.progressEvents.length).toBeGreaterThan(0);

    // View renders minSilenceMs slider + waveform canvas
    const mount = document.createElement('div');
    renderCutSilenceView(mount, ctrl, h.ctx.i18n);
    const sliders = mount.querySelectorAll('input[type="range"]');
    expect(sliders.length).toBe(2);
    expect(mount.querySelector('canvas[aria-label="Audio waveform preview"]')).toBeTruthy();

    // Apply with workOnCopy = true clones, opens cloned sequence, and removes ranges on clone
    const removed = await ctrl.apply();
    expect(removed).toBeGreaterThanOrEqual(0);
    const cloneCall = h.hostCalls.find((c) => c.method === 'sequence.clone');
    const openCall = h.hostCalls.find((c) => c.method === 'sequence.open');
    const removeCall = h.hostCalls.find((c) => c.method === 'clip.removeRanges');
    expect(cloneCall).toBeTruthy();
    expect(openCall).toBeTruthy();
    expect(removeCall).toBeTruthy();

    const activeAfter = await h.ctx.host.call('sequence.active');
    expect(activeAfter?.name).toContain('(Cut Silence)');
    expect((openCall!.args[0] as { sequenceId: string }).sequenceId).toBe(activeAfter?.sequenceId);
    expect((removeCall!.args[0] as { sequenceId: string }).sequenceId).toBe(activeAfter?.sequenceId);
  });

  it('Cut Silence: cancels helper silence job when busy signal aborts', async () => {
    const h = await makeHarness(podcastScenario, { locale: 'en' });
    h.helper.setLatency(40);
    const origSilence = h.helper.silence.bind(h.helper);
    let cancelSpy = vi.fn();
    vi.spyOn(h.helper, 'silence').mockImplementation(async (req) => {
      const job = await origSilence(req);
      cancelSpy = vi.fn(job.cancel.bind(job));
      return { ...job, cancel: cancelSpy };
    });

    const ctrl = createCutSilenceController(h.ctx);
    const p = ctrl.analyze();
    await new Promise((r) => setTimeout(r, 10));
    h.abortCurrent();
    await p.catch(() => {});
    expect(cancelSpy).toHaveBeenCalled();
  });

  it('Auto Censor: warns when no transcript exists, scans hits, toggles hits in view, and applies volume+silence, volume+beep (unique runTag), and cut+silence', async () => {
    const h = await makeHarness(podcastScenario, { locale: 'en' });
    const ctrl = createCensorController(h.ctx);

    // 1. Missing transcript -> warning toast instead of silent no-op
    expect(await ctrl.scan()).toBe(0);
    expect(h.warnings.length).toBe(1);

    // 2. Seed transcript with two profanities
    const active = (await h.ctx.host.call('sequence.active'))!;
    await h.ctx.store.writeJson(
      `transcripts/${active.sequenceId}.json`,
      makeTranscript(active.sequenceId, [
        { text: 'Hej', start: 0.5, end: 0.9 },
        { text: 'kurwa', start: 2.0, end: 2.5 },
        { text: 'dobry', start: 3.0, end: 3.5 },
        { text: 'pierdolone', start: 6.0, end: 6.6 },
      ]),
    );

    const hitCount = await ctrl.scan();
    expect(hitCount).toBe(2);

    // 3. View renders checkboxes wired to toggleHit
    const mount = document.createElement('div');
    renderCensorView(mount, ctrl, h.ctx.i18n);
    const checkboxes = [...mount.querySelectorAll('.tx-tool-censor__hit input[type="checkbox"]')] as HTMLInputElement[];
    expect(checkboxes.length).toBe(2);
    expect(checkboxes.every((c) => c.checked)).toBe(true);

    // Uncheck the second hit via DOM event
    checkboxes[1]!.checked = false;
    checkboxes[1]!.dispatchEvent(new Event('change'));
    expect(ctrl.getState().disabledHitIndices).toEqual([1]);

    // 4. Apply volume + silence -> param.write with AE.ADBE AudVolume setKeys, NO clip.place
    ctrl.dispatch({ type: 'setMethod', method: 'volume' });
    ctrl.dispatch({ type: 'setSound', sound: 'silence' });
    const appliedVolSil = await ctrl.apply();
    expect(appliedVolSil).toBe(1);

    const paramWriteCalls = h.hostCalls.filter((c) => c.method === 'param.write');
    expect(paramWriteCalls.length).toBe(1);
    const ops = (paramWriteCalls[0]!.args[0] as { ops: ParamWriteOp[] }).ops;
    expect(ops.length).toBeGreaterThan(0);
    expect(ops.every((o) => o.op === 'setKeys' && o.param.matchName === 'AE.ADBE AudVolume')).toBe(true);
    expect(h.hostCalls.filter((c) => c.method === 'clip.place').length).toBe(0);

    // 5. Re-enable both hits, apply volume + beep -> dips AND places 1kHz WAV with sequenceId & unique runTag
    ctrl.dispatch({ type: 'toggleHit', index: 1 });
    ctrl.dispatch({ type: 'setSound', sound: 'beep' });
    const appliedVolBeep1 = await ctrl.apply();
    expect(appliedVolBeep1).toBe(2);

    const importCalls1 = h.hostCalls.filter((c) => c.method === 'project.importFiles');
    const placeCalls1 = h.hostCalls.filter((c) => c.method === 'clip.place');
    expect(placeCalls1.length).toBe(2);
    for (const pc of placeCalls1) {
      const arg = pc.args[0] as { sequenceId?: string; trackType: string };
      expect(arg.sequenceId).toBe(active.sequenceId);
      expect(arg.trackType).toBe('audio');
    }
    const firstWavPath = (importCalls1[0]!.args[0] as { paths: string[] }).paths[0]!;

    // Re-run produces a new unique runTag filename (does not overwrite first run's WAV)
    await ctrl.apply();
    const importCalls2 = h.hostCalls.filter((c) => c.method === 'project.importFiles');
    const secondRunWavPath = (importCalls2[2]!.args[0] as { paths: string[] }).paths[0]!;
    expect(secondRunWavPath).not.toBe(firstWavPath);

    // 6. Apply cut + silence on fresh harness -> calls clip.razor and clip.setDisabled
    const hCut = await makeHarness(podcastScenario, { locale: 'en' });
    const activeCut = (await hCut.ctx.host.call('sequence.active'))!;
    await hCut.ctx.store.writeJson(
      `transcripts/${activeCut.sequenceId}.json`,
      makeTranscript(activeCut.sequenceId, [
        { text: 'ok', start: 0.5, end: 0.9 },
        { text: 'kurwa', start: 4.0, end: 4.6 },
      ]),
    );
    const cutCtrl = createCensorController(hCut.ctx);
    expect(await cutCtrl.scan()).toBe(1);
    cutCtrl.dispatch({ type: 'setMethod', method: 'cut' });
    cutCtrl.dispatch({ type: 'setSound', sound: 'silence' });
    expect(await cutCtrl.apply()).toBe(1);

    expect(hCut.hostCalls.some((c) => c.method === 'clip.razor')).toBe(true);
    expect(hCut.hostCalls.some((c) => c.method === 'clip.setDisabled')).toBe(true);
    expect(hCut.hostCalls.some((c) => c.method === 'clip.place')).toBe(false);
  });

  it('Paste Image: ensures helper ready, persists & calls helper.setSmartPaste, passes sequenceId, and resolves localized Premiere Scale param', async () => {
    const h = await makeHarness(podcastScenario, { locale: 'pl' });
    h.helper.setClipboardImage(1280, 720);
    h.helper.stop();
    const startSpy = vi.spyOn(h.helper, 'start');
    const smartPasteSpy = vi.spyOn(h.helper, 'setSmartPaste');

    // Simulate Polish Premiere Pro Motion component ("Ruch" / "Skala")
    const origHostCall = h.ctx.host.call.bind(h.ctx.host);
    const localizedComps: ComponentInfo[] = [
      {
        index: 0,
        displayName: 'Ruch',
        matchName: 'AE.ADBE Motion',
        params: [
          { index: 0, displayName: 'Pozycja', timeVarying: false, value: [0.5, 0.5] },
          { index: 1, displayName: 'Skala', timeVarying: false, value: 100 },
          { index: 2, displayName: 'Obrót', timeVarying: false, value: 0 },
        ],
      },
    ];
    let scaleWriteOp: ParamWriteOp | null = null;
    h.ctx.host = {
      call(method, ...args) {
        if (method === 'clip.components') {
          return Promise.resolve(localizedComps) as never;
        }
        if (method === 'param.write') {
          const ops = (args[0] as { ops: ParamWriteOp[] }).ops;
          scaleWriteOp = ops[0] ?? null;
          return Promise.resolve({ applied: ops.length }) as never;
        }
        return (origHostCall as (m: string, ...a: unknown[]) => Promise<unknown>)(method, ...args) as never;
      },
    };

    const ctrl = createPasteController(h.ctx);

    // Toggle smartPasteWin -> persists to settings and calls helper.setSmartPaste
    await ctrl.setSmartPasteWin(false);
    expect(ctrl.getState().smartPasteWin).toBe(false);
    expect(h.ctx.settings.get('hotkeys.smartPasteWin')).toBe(false);
    expect(smartPasteSpy).toHaveBeenCalledWith(false, 'Ctrl+V');
    expect(startSpy).toHaveBeenCalledTimes(1);

    // Paste from clipboard -> passes sequenceId and writes Scale on localized Polish param
    const pasted = await ctrl.pasteFromClipboard();
    expect(pasted).toBe(true);

    const active = (await origHostCall('sequence.active'))!;
    const placeCall = h.hostCalls.find((c) => c.method === 'clip.place');
    expect(placeCall).toBeTruthy();
    expect((placeCall!.args[0] as { sequenceId?: string }).sequenceId).toBe(active.sequenceId);
    expect(scaleWriteOp).toBeTruthy();
    expect(scaleWriteOp!.op).toBe('setStatic');
    expect(scaleWriteOp!.param.paramIndex).toBe(1);
    expect(scaleWriteOp!.param.displayName).toBe('Skala');

    // Unknown locale displayName still falls back to Motion param index 1
    localizedComps[0]!.params[1]!.displayName = '拡大縮小';
    scaleWriteOp = null;
    expect(await ctrl.pasteFromClipboard()).toBe(true);
    expect(scaleWriteOp).toBeTruthy();
    expect(scaleWriteOp!.param.paramIndex).toBe(1);

    // View renders Polish labels (no hardcoded Fit/Fill/Duration)
    const mount = document.createElement('div');
    renderPasteView(mount, ctrl, h.ctx.i18n);
    expect(mount.textContent).toContain('Dopasuj');
    expect(mount.textContent).toContain('Wypełnij');
    expect(mount.textContent).toContain('Czas trwania');
  });

  it('Scanner: scans qa-problems, renders wrapped finding buttons, jumps playhead, and exports Markdown report', async () => {
    const h = await makeHarness(qaScenario, { locale: 'en' });
    const ctrl = createScannerController(h.ctx);
    const findings = await ctrl.scan();
    expect(findings.length).toBeGreaterThan(0);

    const mount = document.createElement('div');
    renderScannerView(mount, ctrl, h.ctx.i18n);
    const findingBtns = mount.querySelectorAll('.tx-tool-scanner__findings > .tx-btn--ghost');
    expect(findingBtns.length).toBe(findings.length);

    // Clicking first finding button invokes sequence.playhead.set cleanly
    (findingBtns[0] as HTMLButtonElement).click();
    await vi.waitFor(() => {
      expect(h.hostCalls.some((c) => c.method === 'sequence.playhead.set')).toBe(true);
    });

    const md = await ctrl.exportReport();
    expect(md).toContain('#');
  });
});
