// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { createMockBridge } from '../../src/bridge/index';
import type { MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import keyframes from '../../src/bridge/mock/scenarios/keyframes.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { createEmptyLibraryCatalog, type LibraryItem } from '../../src/core/library/catalog';
import { createUndoHistory } from '../../src/core/undo/history';
import { createI18n } from '../../src/panel/i18n/index';
import enMessages from '../../src/panel/i18n/en.json';
import { createLibraryController } from '../../src/panel/modules/library/controller';
import { renderLibraryView } from '../../src/panel/modules/library/view';
import type { ToolContext } from '../../src/panel/modules/types';

const read = (file: string) => readFileSync(resolve(__dirname, '../../', file), 'utf8');
const bundleSource = read('dist/cep/jsx/texther.jsx');
const shippedCatalog = JSON.parse(read('assets/library/catalog.json')) as { items: LibraryItem[] };
const pack = { items: shippedCatalog.items.filter((i) => i.kind !== 'sfx') };
const sound: LibraryItem = {
  id: 'sound',
  name: 'Whoosh',
  category: 'sfx',
  kind: 'sfx',
  durationSec: 0.5,
  aspect: 'any',
  tags: ['wind'],
  file: 'sfx/whoosh.wav',
  preview: { poster: 'previews/wave.svg' },
};

async function setup(selected = true) {
  const scenario = structuredClone(keyframes) as MockScenario;
  const seq = scenario.sequences[0]!;
  const main = seq.videoTracks[0]!;
  for (const [i, clip] of main.clips.entries()) clip.selected = selected && i === 0;
  seq.videoTracks.push(
    { name: 'V2', clips: [{ ...main.clips[0]!, nodeId: 'upper', selected: false }] },
    { name: 'V3', locked: true, clips: [] },
    { name: 'V4', clips: [] },
  );
  seq.audioTracks.push(
    { name: 'A1', locked: true, clips: [] },
    {
      name: 'A2',
      clips: [{ nodeId: 'music', name: 'music', startTicks: '300000000000', endTicks: '450000000000' }],
    },
    { name: 'A3', clips: [] },
  );
  const bridge = await createMockBridge({ bundleSource, scenario });
  const { fs, paths, host, store, bus, helper } = bridge;
  const root = fs.join(paths.extensionRoot, 'assets', 'library');
  await fs.writeText(
    fs.join(root, 'catalog.json'),
    JSON.stringify({ ...createEmptyLibraryCatalog(), items: [...pack.items, sound] }),
  );
  for (const item of pack.items.filter((i) => i.kind === 'preset'))
    await fs.writeText(fs.join(root, item.file), read('assets/library/' + item.file));
  await fs.writeBinary(fs.join(root, sound.file), new Uint8Array([82, 73, 70, 70]));
  const settings = createSettingsStore(store, bus);
  await settings.load();
  const ctx: ToolContext = {
    host,
    helper,
    store,
    bus,
    fs,
    paths,
    settings,
    undo: createUndoHistory(10),
    caps: await host.call('app.caps'),
    clock: { now: Date.now },
    i18n: createI18n('en', { messages: enMessages }),
    toast: { show: vi.fn(), info: vi.fn(), warning: vi.fn(), success: vi.fn(), error: vi.fn() },
    busy: {
      run: async (_label, fn) => fn(new AbortController().signal, { setProgress() {}, setLabel() {} }),
      cancelCurrent() {},
      isBusy: () => false,
    },
  };
  const ctrl = createLibraryController(ctx);
  await ctrl.refresh();
  const calls = vi.spyOn(host, 'call');
  const get = (name: string) => ctrl.getState().items.find((item) => item.name === name)!;
  return { ctrl, ctx, calls, get };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('Package 2 Library', () => {
  it.each([true, false])('applies a native preset once, reusing effects (selection %s)', async (selected) => {
    const { ctrl, calls, get, ctx } = await setup(selected);
    const item = get('Whip Pan Left');
    expect(await ctrl.insertItem(item), JSON.stringify(vi.mocked(ctx.toast.error).mock.calls)).toBe(true);
    expect(await ctrl.insertItem(item)).toBe(true);
    expect(calls.mock.calls.filter(([method]) => method === 'effect.add')).toHaveLength(2);
    const writes = calls.mock.calls.filter(([method]) => method === 'param.write');
    expect(writes).toHaveLength(2);
    expect(writes[0]?.[1]).toMatchObject({
      ops: [
        { op: 'setKeys', param: { nodeId: selected ? 'kf-c1' : 'upper', matchName: 'AE.ADBE Geometry2' } },
        { op: 'setKeys', param: { displayName: 'Scale' } },
        { op: 'setKeys', param: { displayName: 'Amount' } },
      ],
    });
    await ctx.fs.writeText(item.path, '{"version":2}');
    expect(await ctrl.insertItem(item)).toBe(false);
    expect(calls.mock.calls.filter(([method]) => method === 'param.write')).toHaveLength(2);
  });
  it('reserves the entire duration on the lowest open unlocked track for overlays and sounds', async () => {
    const { ctrl, calls, get } = await setup();
    expect(await ctrl.insertItem(get('Amber Focus Box'))).toBe(true);
    expect(await ctrl.insertItem(get('Whoosh'))).toBe(true);
    expect(calls.mock.calls.filter(([m]) => m === 'project.importFiles')).toHaveLength(2);
    expect(calls.mock.calls.filter(([m]) => m === 'clip.place').map(([, p]) => p)).toMatchObject([
      { trackType: 'video', trackIndex: 3, startTicks: '254016000000', durationTicks: '1270080000000' },
      { trackType: 'audio', trackIndex: 2, startTicks: '254016000000', durationTicks: '127008000000' },
    ]);
    expect(await ctrl.insertItem(get('Whoosh'))).toBe(true);
    expect(calls).toHaveBeenCalledWith('sequence.addTracks', { audio: 1, video: 0 });
  });
  it('filters poster tiles, saves stars and keeps zero matches empty', async () => {
    const { ctrl, ctx, calls } = await setup();
    const root = document.createElement('div');
    document.body.append(root);
    const draw = () => renderLibraryView(root, ctrl, ctx.i18n);
    ctrl.subscribe(draw);
    draw();
    const click = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!.click();
    expect(root.querySelectorAll('.tx-lib-chip')).toHaveLength(15);
    click('[data-category="transitions"]');
    expect(root.querySelectorAll('img[data-motion]')).toHaveLength(9);
    click('.tx-lib-star');
    click('[data-category="favorites"]');
    expect(root.querySelectorAll('.tx-lib-tile')).toHaveLength(1);
    expect(calls).not.toHaveBeenCalledWith('sequence.active');
    const next = createLibraryController(ctx);
    await next.refresh();
    expect(next.getState().favoriteIds.size).toBe(1);
    click('[data-category="highlight"]');
    expect(root.querySelector('img')?.src).toMatch(/overlays\/lib-amber-focus-box\.png$/);
    expect(root.textContent).toContain('1080 × 1080');
    ctrl.dispatch({ type: 'setQuery', query: 'zzznomatch' });
    await ctrl.refresh();
    expect(root.querySelectorAll('.tx-lib-tile')).toHaveLength(0);
  });
  it('plays local bytes, handles stop and releases the active Blob URL without inserting audio', async () => {
    const { ctrl, ctx, calls, get } = await setup();
    const play = vi.fn().mockResolvedValue(undefined),
      pause = vi.fn();
    vi.stubGlobal(
      'Audio',
      class {
        play = play;
        pause = pause;
        removeAttribute() {}
      },
    );
    const revoke = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: revoke });
    const readBytes = vi.spyOn(ctx.fs, 'readBinary');
    const sound = get('Whoosh');
    await ctrl.togglePreview(sound);
    expect(ctrl.getState().playingId).toBe(sound.id);
    expect(readBytes).toHaveBeenCalledWith(sound.path);
    expect(play).toHaveBeenCalledOnce();
    await ctrl.togglePreview(sound);
    expect(pause).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith('blob:test');
    expect(ctrl.getState().playingId).toBeNull();
    expect(calls).not.toHaveBeenCalled();
  });
});
