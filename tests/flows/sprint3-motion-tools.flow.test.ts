// spec: PLAN Sprint 3 (E2E flow tests for Animator, Floating Animator Window, Tracker, Zoom & Infinity Zoom)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mountAnimatorWindow } from '../../src/animator/main';
import { createMockBridge } from '../../src/bridge/index';
import { MockHelper } from '../../src/bridge/mock/mock-helper';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import keyframesScenario from '../../src/bridge/mock/scenarios/keyframes.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { deepClone } from '../../src/core/util/deep-equal';
import { createUndoHistory } from '../../src/core/undo/history';
import { createI18n } from '../../src/panel/i18n/index';
import { createAnimatorController } from '../../src/panel/modules/animator/controller';
import { buildClampedRoi, createTrackerController } from '../../src/panel/modules/tracker/controller';
import { renderTrackerView } from '../../src/panel/modules/tracker/view';
import { type ToolContext } from '../../src/panel/modules/types';
import { createZoomController } from '../../src/panel/modules/zoom/controller';
import { renderZoomView } from '../../src/panel/modules/zoom/view';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

interface TestHarness {
  bridge: Awaited<ReturnType<typeof createMockBridge>>;
  ctx: ToolContext;
  toasts: { level: string; title: string; detail?: string }[];
}

async function makeHarness(
  scenario: MockScenario,
  opts?: { locale?: 'en' | 'pl'; helperStartReady?: boolean },
): Promise<TestHarness> {
  const bridge = await createMockBridge({
    bundleSource: jsxBundle,
    scenario: deepClone(scenario),
  });
  if (opts?.helperStartReady === false && bridge.helper instanceof MockHelper) {
    bridge.helper.stop();
  }
  const settings = createSettingsStore(bridge.store, bridge.bus);
  await settings.load();
  const caps = await bridge.host.call('app.caps');
  const toasts: { level: string; title: string; detail?: string }[] = [];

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
    toast: {
      show(t) {
        toasts.push({ level: t.kind, title: t.title, ...(t.detail ? { detail: t.detail } : {}) });
      },
      info(title, detail) {
        toasts.push({ level: 'info', title, ...(detail ? { detail } : {}) });
      },
      success(title, detail) {
        toasts.push({ level: 'success', title, ...(detail ? { detail } : {}) });
      },
      warning(title, detail) {
        toasts.push({ level: 'warn', title, ...(detail ? { detail } : {}) });
      },
      error(title, detail) {
        toasts.push({ level: 'error', title, ...(detail ? { detail } : {}) });
      },
    },
    undo: createUndoHistory(20),
    caps,
    i18n: createI18n(opts?.locale ?? 'en'),
    paths: bridge.paths,
    fs: bridge.fs,
    clock: { now: () => 1_700_000_000_000 },
  };
  return { bridge, ctx, toasts };
}

function makePolishMotionScenario(): MockScenario {
  const base = deepClone(keyframesScenario as unknown as MockScenario);
  const clip1 = base.sequences[0]!.videoTracks[0]!.clips[0]!;
  const clip2 = base.sequences[0]!.videoTracks[0]!.clips[1]!;
  clip1.components = [
    {
      displayName: 'Ruch',
      matchName: 'AE.ADBE Motion',
      params: [
        {
          displayName: 'Pozycja',
          timeVarying: true,
          value: [0.5, 0.5],
          keys: [
            { ticks: '0', value: [0.4, 0.5] },
            { ticks: '254016000000', value: [0.6, 0.5] },
          ],
        },
        {
          displayName: 'Skala',
          timeVarying: true,
          value: 100,
          keys: [
            { ticks: '0', value: 100 },
            { ticks: '254016000000', value: 150 },
          ],
        },
        { displayName: 'Obrót', value: 0 },
        { displayName: 'Punkt zakotwiczenia', value: [0.5, 0.5] },
      ],
    },
  ];
  clip2.components = [
    {
      displayName: 'Ruch',
      matchName: 'AE.ADBE Motion',
      params: [
        { displayName: 'Pozycja', value: [0.65, 0.35] },
        { displayName: 'Skala', value: 135 },
        { displayName: 'Obrót', value: 15 },
        { displayName: 'Punkt zakotwiczenia', value: [0.5, 0.5] },
      ],
    },
  ];
  base.sequences[0]!.videoTracks[0]!.clips[2]!.selected = false;
  return base;
}

describe('Sprint 3 E2E — Animator, Floating Animator Window, Tracker & Zoom', () => {
  it('Animator Transfer copies Motion keyframes + static values to Transform, sets Shutter Angle & resets Motion', async () => {
    const scenario = makePolishMotionScenario();
    const { bridge, ctx } = await makeHarness(scenario, { locale: 'pl' });
    const ctrl = createAnimatorController(ctx, 'transfer');
    ctrl.dispatch({ type: 'setShutterAngle', angle: 240 });
    ctrl.dispatch({ type: 'setResetMotion', value: true });

    const count = await ctrl.applyTransfer();
    expect(count).toBe(2);

    const snap = await bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    const clip1 = snap.videoTracks[0]!.clips[0]!;
    const clip2 = snap.videoTracks[0]!.clips[1]!;

    // Keyframed clip1 -> Transform has copied Position & Scale keyframes + shutter settings
    const tf1 = clip1.components?.find((c) => c.matchName === 'AE.ADBE Geometry2');
    expect(tf1).toBeDefined();
    const tf1Pos = tf1!.params.find((p) => p.displayName === 'Position');
    const tf1Scale = tf1!.params.find((p) => p.displayName === 'Scale');
    const tf1UseComp = tf1!.params.find((p) => p.displayName.toLowerCase().includes('use composition'));
    const tf1Shutter = tf1!.params.find((p) => p.displayName === 'Shutter Angle');

    expect(tf1Pos?.timeVarying).toBe(true);
    expect(tf1Pos?.keys?.length).toBe(2);
    expect(tf1Pos?.keys?.[0]?.value).toEqual([0.4, 0.5]);
    expect(tf1Pos?.keys?.[1]?.value).toEqual([0.6, 0.5]);
    expect(tf1Scale?.timeVarying).toBe(true);
    expect(tf1Scale?.keys?.length).toBe(2);
    expect(tf1Scale?.keys?.[1]?.value).toBe(150);
    expect(tf1UseComp?.value).toBe(false);
    expect(tf1Shutter?.value).toBe(240);

    // Motion on clip1 was reset because resetMotion === true
    const m1 = clip1.components?.find((c) => c.matchName === 'AE.ADBE Motion');
    const m1Pos = m1!.params.find((p) => p.displayName === 'Pozycja');
    const m1Scale = m1!.params.find((p) => p.displayName === 'Skala');
    expect(m1Pos?.timeVarying).toBe(false);
    expect(m1Pos?.value).toEqual([0.5, 0.5]);
    expect(m1Scale?.timeVarying).toBe(false);
    expect(m1Scale?.value).toBe(100);

    // Static clip2 was NOT skipped and transferred its static Position/Scale/Rotation
    const tf2 = clip2.components?.find((c) => c.matchName === 'AE.ADBE Geometry2');
    expect(tf2).toBeDefined();
    expect(tf2!.params.find((p) => p.displayName === 'Position')?.value).toEqual([0.65, 0.35]);
    expect(tf2!.params.find((p) => p.displayName === 'Scale')?.value).toBe(135);
    expect(tf2!.params.find((p) => p.displayName === 'Rotation')?.value).toBe(15);
  });

  it('Animator Anchor preserves keyframes (no setStatic wipe) and works on Polish Premiere params', async () => {
    const scenario = makePolishMotionScenario();
    const { bridge, ctx } = await makeHarness(scenario, { locale: 'pl' });
    const ctrl = createAnimatorController(ctx, 'anchor');
    ctrl.dispatch({ type: 'setAnchorPreset', preset: 'top-left' });

    const count = await ctrl.applyAnchor();
    expect(count).toBe(2);

    const snap = await bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    const clip1 = snap.videoTracks[0]!.clips[0]!;
    const motion1 = clip1.components?.find((c) => c.matchName === 'AE.ADBE Motion');
    expect(motion1).toBeDefined();
    const pos1 = motion1!.params.find((p) => p.displayName === 'Pozycja')!;
    const anc1 = motion1!.params.find((p) => p.displayName === 'Punkt zakotwiczenia')!;

    expect(anc1.value).toEqual([0, 0]);
    expect(pos1.timeVarying).toBe(true);
    expect(pos1.keys?.length).toBe(2);
    // At t=0: pos=[0.4,0.5], scale=100%, anchor (0.5,0.5)->(0,0) => delta (-0.5,-0.5) => pos'=[-0.1, 0]
    const k0 = pos1.keys![0]!.value as number[];
    const k1 = pos1.keys![1]!.value as number[];
    expect(k0[0]).toBeCloseTo(-0.1, 5);
    expect(k0[1]).toBeCloseTo(0, 5);
    // At t=10s: pos=[0.6,0.5], scale=150%, anchor (0.5,0.5)->(0,0) => delta (-0.75,-0.75) => pos'=[-0.15, -0.25]
    expect(k1[0]).toBeCloseTo(-0.15, 5);
    expect(k1[1]).toBeCloseTo(-0.25, 5);
  });

  it('Animator Ease & Ramp apply cleanly and Floating Animator Window mounts functional UI in EN and PL', async () => {
    const { bridge, ctx } = await makeHarness(keyframesScenario as unknown as MockScenario);
    const ctrl = createAnimatorController(ctx, 'ease');
    ctrl.dispatch({ type: 'setCurve', curve: [0.2, 0.8, 0.2, 1] });
    expect(await ctrl.applyEase()).toBeGreaterThanOrEqual(1);

    const snapAfterEase = await bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    const easedPos = snapAfterEase.videoTracks[0]!.clips[0]!.components![0]!.params[0]!;
    expect(easedPos.keys!.length).toBeGreaterThan(2);

    ctrl.dispatch({ type: 'setRampPreset', preset: 'burst' });
    ctrl.dispatch({ type: 'setRampIntensity', intensity: 1.5 });
    expect(await ctrl.applyRamp()).toBe(3);

    // Mount Floating Animator Window (replaces old static stub)
    const root = document.createElement('div');
    document.body.appendChild(root);
    const win = await mountAnimatorWindow({
      rootEl: root,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: 'win',
      hostUiLocale: 'en_US',
      initialTab: 'transfer',
    });

    expect(root.querySelector('.tx-tool-animator')).not.toBeNull();
    expect(root.textContent).toContain('Shutter Angle');
    expect(root.textContent).toContain('Reset Motion');
    expect(root.textContent).not.toContain('Animator · Ease');

    await win.settings.set('ui.language', 'pl');
    expect(win.getI18n().locale).toBe('pl');
    expect(root.textContent).toContain('Kąt migawki');
    expect(root.textContent).toContain('Resetuj Ruch');

    win.destroy();
    root.remove();
  });

  it('Tracker auto-starts helper, clamps ROI, loads real frame, and writes Point, Stabilize & Planar Corner Pin keys', async () => {
    // 1. ROI clamping at corners
    const roiCorner = buildClampedRoi([0.01, 0.99], 0.1);
    expect(roiCorner.x).toBeGreaterThanOrEqual(0);
    expect(roiCorner.y).toBeGreaterThanOrEqual(0);
    expect(roiCorner.x + roiCorner.w).toBeLessThanOrEqual(1);
    expect(roiCorner.y + roiCorner.h).toBeLessThanOrEqual(1);

    // 2. Point mode with stopped helper (tests ensureHelperReady) + Polish Motion params + Load frame
    const plScenario = makePolishMotionScenario();
    plScenario.sequences[0]!.videoTracks[0]!.clips[1]!.selected = false;
    const { bridge, ctx } = await makeHarness(plScenario, { locale: 'pl', helperStartReady: false });
    expect(bridge.helper.status().state).toBe('stopped');

    const ctrl = createTrackerController(ctx);
    ctrl.dispatch({ type: 'setPoint', point: [0.02, 0.02] });

    const loaded = await ctrl.loadFrame();
    expect(loaded).toBe(true);
    expect(ctrl.getState().frameDataUrl?.startsWith('data:image/png;base64,')).toBe(true);

    const viewHost = document.createElement('div');
    renderTrackerView(viewHost, ctrl, ctx.i18n);
    const frameImg = viewHost.querySelector('img.tx-tool-tracker__frame-img') as HTMLImageElement | null;
    expect(frameImg?.src).toContain('data:image/png;base64,');

    const pointFrames = await ctrl.runTrack();
    expect(bridge.helper.status().state).toBe('ready');
    expect(pointFrames).toBeGreaterThan(2);

    const snapPoint = await bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    const posPoint = snapPoint.videoTracks[0]!.clips[0]!.components![0]!.params.find((p) => p.displayName === 'Pozycja')!;
    expect(posPoint.timeVarying).toBe(true);
    expect(posPoint.keys!.length).toBe(pointFrames);

    // 3. Stabilize mode -> writes Position + Scale keyframes
    ctrl.dispatch({ type: 'setMode', mode: 'stabilize' });
    ctrl.dispatch({ type: 'setMaxZoomPct', maxZoomPct: 125 });
    const stabFrames = await ctrl.runTrack();
    expect(stabFrames).toBeGreaterThan(2);

    const snapStab = await bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    const motionStab = snapStab.videoTracks[0]!.clips[0]!.components![0]!;
    const stabPos = motionStab.params.find((p) => p.displayName === 'Pozycja')!;
    const stabScale = motionStab.params.find((p) => p.displayName === 'Skala')!;
    expect(stabPos.keys!.length).toBe(stabFrames);
    expect(stabScale.keys!.length).toBe(stabFrames);

    // 4. Planar mode -> ensures AE.ADBE Corner Pin + writes all 4 corner keyframes
    const planarScenario = deepClone(keyframesScenario as unknown as MockScenario);
    planarScenario.sequences[0]!.videoTracks[0]!.clips[0]!.selected = true;
    planarScenario.sequences[0]!.videoTracks[0]!.clips[1]!.selected = false;
    planarScenario.sequences[0]!.videoTracks[0]!.clips[2]!.selected = false;
    planarScenario.sequences[0]!.videoTracks[0]!.clips[0]!.components!.push({
      displayName: 'Corner Pin',
      matchName: 'AE.ADBE Corner Pin',
      params: [
        { displayName: 'Upper Left', value: [0, 0] },
        { displayName: 'Upper Right', value: [1, 0] },
        { displayName: 'Lower Left', value: [0, 1] },
        { displayName: 'Lower Right', value: [1, 1] },
      ],
    });
    const planarH = await makeHarness(planarScenario);
    const planarCtrl = createTrackerController(planarH.ctx);
    planarCtrl.dispatch({ type: 'setMode', mode: 'planar' });
    const planarFrames = await planarCtrl.runTrack();
    expect(planarFrames).toBeGreaterThan(2);

    const snapPlanar = await planarH.bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    const cp = snapPlanar.videoTracks[0]!.clips[0]!.components?.find((c) => c.matchName === 'AE.ADBE Corner Pin');
    expect(cp).toBeDefined();
    for (const cornerName of ['Upper Left', 'Upper Right', 'Lower Left', 'Lower Right']) {
      const p = cp!.params.find((param) => param.displayName === cornerName)!;
      expect(p.timeVarying).toBe(true);
      expect(p.keys!.length).toBe(planarFrames);
    }

    // Planar mode also adds AE.ADBE Corner Pin automatically when missing
    const noCpScenario = deepClone(keyframesScenario as unknown as MockScenario);
    noCpScenario.sequences[0]!.videoTracks[0]!.clips[1]!.selected = false;
    noCpScenario.sequences[0]!.videoTracks[0]!.clips[2]!.selected = false;
    const noCpH = await makeHarness(noCpScenario);
    const noCpCtrl = createTrackerController(noCpH.ctx);
    noCpCtrl.dispatch({ type: 'setMode', mode: 'planar' });
    expect(await noCpCtrl.runTrack()).toBeGreaterThan(2);
    const snapAddedCp = await noCpH.bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    expect(
      snapAddedCp.videoTracks[0]!.clips[0]!.components?.some(
        (c) => c.matchName === 'AE.ADBE Corner Pin' || c.displayName === 'Corner Pin',
      ),
    ).toBe(true);
  });

  it('Zoom snaps frame, supports In/Out on Polish params, writes exponential Infinity Zoom pair & Auto SFX', async () => {
    // 1. Basic Zoom In/Out on Polish Motion params + Snap frame + graceful Auto SFX warning
    const plScenario = makePolishMotionScenario();
    const { bridge, ctx, toasts } = await makeHarness(plScenario, { locale: 'pl' });
    const ctrl = createZoomController(ctx);

    expect(await ctrl.snapFrame()).toBe(true);
    expect(ctrl.getState().frameDataUrl?.startsWith('data:image/png;base64,')).toBe(true);

    const viewHost = document.createElement('div');
    renderZoomView(viewHost, ctrl, ctx.i18n);
    expect(viewHost.querySelector('img.tx-tool-zoom__frame-img')).not.toBeNull();
    expect(viewHost.textContent).toContain('Przybliż');
    expect(viewHost.textContent).toContain('Oddal');

    ctrl.dispatch({ type: 'setDirection', direction: 'out' });
    ctrl.dispatch({ type: 'setAutoSfx', enabled: true });
    expect(await ctrl.applyZoom()).toBe(true);
    expect(toasts.some((t) => t.level === 'warn')).toBe(true);

    const snapZoomOut = await bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    const zoomScale = snapZoomOut.videoTracks[0]!.clips[0]!.components![0]!.params.find((p) => p.displayName === 'Skala')!;
    const zoomOutKeys = zoomScale.keys!.filter((k) => BigInt(k.ticks) >= BigInt(snapZoomOut.playheadTicks));
    expect(zoomOutKeys.length).toBeGreaterThan(2);
    // Direction 'out': starts zoomed in (200% for w=0.5 box) and settles to 100%
    expect(Number(zoomOutKeys[0]!.value)).toBeGreaterThan(150);
    expect(Number(zoomOutKeys[zoomOutKeys.length - 1]!.value)).toBeCloseTo(100, 3);

    // 2. Infinity Zoom pair (selected clip + adjacent next clip) + Auto SFX file placement
    const infScenario = deepClone(keyframesScenario as unknown as MockScenario);
    // Only select clipA; clipB should be resolved as next adjacent clip on V1!
    infScenario.sequences[0]!.videoTracks[0]!.clips[0]!.selected = true;
    infScenario.sequences[0]!.videoTracks[0]!.clips[1]!.selected = false;
    infScenario.sequences[0]!.videoTracks[0]!.clips[2]!.selected = false;

    const infH = await makeHarness(infScenario);
    const sfxDir = infH.bridge.fs.join(infH.bridge.paths.extensionRoot, 'assets', 'sfx');
    await infH.bridge.fs.mkdir(sfxDir);
    await infH.bridge.fs.writeText(infH.bridge.fs.join(sfxDir, 'whoosh-zoom-in.wav'), 'RIFF_SFX');

    const infCtrl = createZoomController(infH.ctx);
    infCtrl.dispatch({ type: 'setMode', mode: 'infinity' });
    infCtrl.dispatch({ type: 'setDirection', direction: 'in' });
    infCtrl.dispatch({ type: 'setBox', box: { x: 0.3, y: 0.25, w: 0.4, h: 0.4 } });
    infCtrl.dispatch({ type: 'setDurationFrames', frames: 10 });
    infCtrl.dispatch({ type: 'setAutoSfx', enabled: true });

    expect(await infCtrl.applyZoom()).toBe(true);

    const snapInf = await infH.bridge.host.call('sequence.snapshot', { sequenceId: 'seq-kf', components: true });
    const clipA = snapInf.videoTracks[0]!.clips[0]!;
    const clipB = snapInf.videoTracks[0]!.clips[1]!;

    const aPos = clipA.components![0]!.params.find((p) => p.displayName === 'Position')!;
    const aScale = clipA.components![0]!.params.find((p) => p.displayName === 'Scale')!;
    const bPos = clipB.components![0]!.params.find((p) => p.displayName === 'Position')!;
    const bScale = clipB.components![0]!.params.find((p) => p.displayName === 'Scale')!;

    expect(aScale.keys!.length).toBeGreaterThanOrEqual(10);
    expect(aPos.keys!.length).toBeGreaterThanOrEqual(10);
    expect(bScale.keys!.length).toBeGreaterThanOrEqual(10);
    expect(bPos.keys!.length).toBeGreaterThanOrEqual(10);

    // Verify Infinity Zoom exponential continuity invariant: clipA end scaleFactor === 1 / clipB start scaleFactor
    const aEndScaleFactor = Number(aScale.keys![aScale.keys!.length - 1]!.value) / 100;
    const bStartScaleFactor = Number(bScale.keys![0]!.value) / 100;
    expect(aEndScaleFactor).toBeCloseTo(1 / bStartScaleFactor, 5);

    // Verify Auto SFX audio clip was imported and placed on an audio track
    expect(snapInf.audioTracks.length).toBeGreaterThanOrEqual(1);
    const placedSfx = snapInf.audioTracks.flatMap((t) => t.clips);
    expect(placedSfx.length).toBe(1);
    expect(placedSfx[0]!.name).toBe('whoosh-zoom-in.wav');
  });
});
