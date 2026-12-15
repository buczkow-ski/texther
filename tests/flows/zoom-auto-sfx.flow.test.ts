// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import manifest from '../../assets/library/sfx/manifest.json';
import { createMockBridge } from '../../src/bridge/index';
import type { MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import keyframes from '../../src/bridge/mock/scenarios/keyframes.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { secondsToTicks } from '../../src/core/time/ticks';
import { createUndoHistory } from '../../src/core/undo/history';
import { createI18n } from '../../src/panel/i18n/index';
import type { ToolContext } from '../../src/panel/modules/types';
import { createZoomController } from '../../src/panel/modules/zoom/controller';
import { renderZoomView } from '../../src/panel/modules/zoom/view';

// Exercise the real clip.place and project.importFiles handlers without requiring a build.
const jsx = resolve(__dirname, '../../jsx/src');
const bundleSource = readdirSync(jsx)
  .filter((file) => file.endsWith('.jsx'))
  .sort()
  .map((file) => readFileSync(join(jsx, file), 'utf8'))
  .join('\n\n');
const sourceDir = resolve(__dirname, '../../assets/library/sfx');

async function setup(withManifest = true) {
  const scenario = structuredClone(keyframes) as MockScenario;
  scenario.sequences[0]!.audioTracks = [
    { name: 'A1', locked: true, clips: [] },
    {
      name: 'A2',
      clips: [
        { nodeId: 'dialog', name: 'Dialogue', startTicks: '0', endTicks: secondsToTicks(2).toString() },
      ],
    },
    { name: 'A3', clips: [] },
  ];
  const bridge = await createMockBridge({ bundleSource, scenario });
  const { fs, paths, host } = bridge;
  const dir = fs.join(paths.extensionRoot, 'assets', 'library', 'sfx');
  if (withManifest) {
    await fs.writeText(fs.join(dir, 'manifest.json'), readFileSync(join(sourceDir, 'manifest.json'), 'utf8'));
  }
  for (const { file } of manifest.items) {
    await fs.writeBinary(fs.join(dir, file), readFileSync(join(sourceDir, file)));
  }
  const ctx: ToolContext = {
    ...bridge,
    caps: await host.call('app.caps'),
    settings: createSettingsStore(bridge.store, bridge.bus),
    undo: createUndoHistory(10),
    busy: {
      run: async (_label, fn) => fn(new AbortController().signal, { setProgress() {}, setLabel() {} }),
      isBusy: () => false,
      cancelCurrent() {},
    },
    toast: { show() {}, success() {}, info() {}, warning: vi.fn(), error() {} },
    i18n: createI18n('en'),
    clock: { now: () => 0 },
  };
  return { ctx, dir, ctrl: createZoomController(ctx) };
}

describe('Zoom Auto SFX with packaged audio', () => {
  it.each(['in', 'out'] as const)(
    'imports and peak-aligns zoom %s on the first free track',
    async (direction) => {
      const { ctx, dir, ctrl } = await setup();
      const expected = manifest.items.find((item) => item.slug === 'whoosh-zoom-' + direction)!;
      const probe = vi.spyOn(ctx.helper, 'probe');
      const call = vi.spyOn(ctx.host, 'call');
      ctrl.dispatch({ type: 'setDirection', direction });
      ctrl.dispatch({ type: 'setDurationFrames', frames: 12 }); // 25 fps, midpoint at 1.24 s
      ctrl.dispatch({ type: 'setAutoSfx', enabled: true });
      expect(await ctrl.applyZoom()).toBe(true);
      expect(probe).not.toHaveBeenCalled();
      expect(ctx.toast.warning).not.toHaveBeenCalled();
      expect(ctrl.getState()).toMatchObject({
        sfxCounts: { bundled: manifest.items.length, custom: 0 },
        lastSfxName: expected.name,
      });
      const root = document.createElement('div');
      renderZoomView(root, ctrl, ctx.i18n);
      expect(root.querySelector('[role=status]')?.textContent).toContain(expected.name);
      const path = ctx.fs.join(dir, expected.file);
      expect(call).toHaveBeenCalledWith('project.importFiles', { paths: [path], binPath: 'Texther/SFX' });
      const snapshot = await ctx.host.call('sequence.snapshot', { sequenceId: 'seq-kf' });
      expect(snapshot.audioTracks).toHaveLength(3);
      expect(snapshot.audioTracks[0]!.clips).toHaveLength(0);
      expect(snapshot.audioTracks[1]!.clips.map((clip) => clip.name)).toEqual(['Dialogue']);
      const clips = snapshot.audioTracks[2]!.clips;
      expect(clips).toHaveLength(1);
      const clip = clips[0]!;
      expect(clip.mediaPath).toBe(path);
      expect(BigInt(clip.startTicks) + secondsToTicks(expected.peakOffsetSec)).toBe(secondsToTicks(1.24));
      expect(BigInt(clip.endTicks) - BigInt(clip.startTicks)).toBe(secondsToTicks(expected.durationSec));
      expect(await ctrl.applyZoom()).toBe(true);
      expect(call.mock.calls.filter(([method]) => method === 'project.importFiles')).toHaveLength(1);
      expect(call).toHaveBeenCalledWith('sequence.addTracks', { video: 0, audio: 1 });
    },
  );

  it('counts bundled and custom sources as soon as enabled, and hides the hint when disabled', async () => {
    const { ctx, ctrl } = await setup();
    await ctx.fs.writeText(ctx.fs.join(ctx.paths.extensionRoot, 'assets', 'sfx', 'legacy.wav'), 'legacy');
    await ctx.fs.writeText(ctx.fs.join(ctx.paths.dataDir, 'sfx', 'local.wav'), 'local');
    await ctx.store.writeJson('library/user-index.json', { items: [{ path: '/music/user.wav' }] });
    await ctx.host.call('project.importFiles', { paths: ['/project/whip.wav'], binPath: 'Texther/SFX' });
    ctrl.dispatch({ type: 'setAutoSfx', enabled: true });
    await vi.waitFor(() =>
      expect(ctrl.getState().sfxCounts).toEqual({ bundled: manifest.items.length, custom: 4 }),
    );
    const root = document.createElement('div');
    renderZoomView(root, ctrl, ctx.i18n);
    const status = root.querySelector('[role=status]');
    expect(status?.textContent).toContain(String(manifest.items.length));
    expect(status?.textContent).toContain('4');
    ctrl.dispatch({ type: 'setAutoSfx', enabled: false });
    renderZoomView(root, ctrl, ctx.i18n);
    expect(root.querySelector('[role=status]')).toBeNull();
  });

  it('falls back to the packaged directory when the manifest is missing', async () => {
    const { ctx, dir, ctrl } = await setup(false);
    ctrl.dispatch({ type: 'setAutoSfx', enabled: true });
    expect(await ctrl.applyZoom()).toBe(true);
    expect(ctrl.getState().sfxCounts).toEqual({ bundled: manifest.items.length, custom: 0 });
    const snapshot = await ctx.host.call('sequence.snapshot', { sequenceId: 'seq-kf' });
    expect(snapshot.audioTracks[2]!.clips[0]!.mediaPath).toContain(dir + '/');
  });
});
