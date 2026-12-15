// spec: PLAN Phase 4-11 (End-to-end tool flows over MockBridge + real ES3 JSX bundle)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import keyframesScenario from '../../src/bridge/mock/scenarios/keyframes.json';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import qaScenario from '../../src/bridge/mock/scenarios/qa-problems.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { createUndoHistory } from '../../src/core/undo/history';
import { createI18n } from '../../src/panel/i18n/index';
import { createAnimatorController } from '../../src/panel/modules/animator/controller';
import { createCutSilenceController } from '../../src/panel/modules/cut-silence/controller';
import { createNotesController } from '../../src/panel/modules/notes/controller';
import { createPasteController } from '../../src/panel/modules/paste/controller';
import { createScannerController } from '../../src/panel/modules/scanner/controller';
import { createTextAnimateController } from '../../src/panel/modules/text-animate/controller';
import { createTimerController } from '../../src/panel/modules/timer/controller';
import { createTranscribeController } from '../../src/panel/modules/transcribe/controller';
import { type ToolContext } from '../../src/panel/modules/types';
import { createZoomController } from '../../src/panel/modules/zoom/controller';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

async function makeCtx(scenario: unknown, locale: 'en' | 'pl' = 'en'): Promise<ToolContext> {
  const bridge = await createMockBridge({
    bundleSource: jsxBundle,
    scenario: scenario as MockScenario,
  });
  const settings = createSettingsStore(bridge.store, bridge.bus);
  await settings.load();
  const caps = await bridge.host.call('app.caps');
  return {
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
    clock: { now: () => 1_700_000_000_000 },
  };
}

describe('End-to-end tool flows over MockBridge + real JSX bundle', () => {
  it('Transcribe -> Reels Captions -> Manual Animation flow', async () => {
    const ctx = await makeCtx(podcastScenario, 'pl');
    const trCtrl = createTranscribeController(ctx);
    const set = await trCtrl.runTranscribe();
    expect(set).not.toBeNull();
    expect(set!.segments.length).toBeGreaterThan(0);

    const taCtrl = createTextAnimateController(ctx);
    const placed = await taCtrl.applyReelsCaptions();
    expect(placed).toBeGreaterThan(0);

    const animated = await taCtrl.applyManualAnimation(true);
    expect(animated).toBeGreaterThanOrEqual(0);
    trCtrl.destroy();
  });

  it('Cut Silence + Notes (Polish feedback) + Timer CSV (Polish Excel) + Paste Image', async () => {
    const ctx = await makeCtx(podcastScenario, 'pl');

    const silCtrl = createCutSilenceController(ctx);
    const cutCount = await silCtrl.analyze();
    expect(cutCount).toBeGreaterThanOrEqual(0);

    const notesCtrl = createNotesController(ctx);
    notesCtrl.dispatch({
      type: 'setFeedbackDraft',
      text: '0:12 popraw kolor\n1:05-1:15 za głośna muzyka\nw 2 min 30 s dodaj napis',
    });
    const extracted = await notesCtrl.extractFromDraft();
    expect(extracted).toBe(3);
    const synced = await notesCtrl.syncMarkers();
    expect(synced).toBe(3);

    const timerCtrl = createTimerController(ctx);
    const csvPl = await timerCtrl.exportCsv('excel-pl');
    expect(csvPl.startsWith('\uFEFF')).toBe(true);
    expect(csvPl).toContain(';');

    const pasteCtrl = createPasteController(ctx);
    const pasted = await pasteCtrl.pasteFromClipboard();
    expect(typeof pasted).toBe('boolean');
  });

  it('Scanner detects problems in qa-problems.json and exports Markdown report', async () => {
    const ctx = await makeCtx(qaScenario, 'en');
    const scanCtrl = createScannerController(ctx);
    const findings = await scanCtrl.scan();
    expect(findings.length).toBeGreaterThan(0);
    const md = await scanCtrl.exportReport();
    expect(md).toContain('#');
  });

  it('Animator (Ease, Ramp, Anchor, Transfer) + Zoom apply cleanly on keyframes.json', async () => {
    const ctx = await makeCtx(keyframesScenario, 'en');
    const animCtrl = createAnimatorController(ctx);
    expect(await animCtrl.applyEase()).toBeGreaterThanOrEqual(0);
    expect(await animCtrl.applyRamp()).toBeGreaterThanOrEqual(0);
    expect(await animCtrl.applyAnchor()).toBeGreaterThanOrEqual(0);
    expect(await animCtrl.applyTransfer()).toBeGreaterThanOrEqual(0);

    const zoomCtrl = createZoomController(ctx);
    expect(await zoomCtrl.applyZoom()).toBe(true);
  });
});
