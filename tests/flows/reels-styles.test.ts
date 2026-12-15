// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockBridge } from '../../src/bridge/index';
import type { MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import reelsScenario from '../../src/bridge/mock/scenarios/reels-vertical.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { getReelsStylePreset, REELS_STYLE_PRESETS } from '../../src/core/captions/data/reels-styles';
import { createUndoHistory } from '../../src/core/undo/history';
import { createI18n } from '../../src/panel/i18n/index';
import { createTextAnimateController } from '../../src/panel/modules/text-animate/controller';
import {
  renderCaptionCardPngBytes,
  renderReelsPreview,
} from '../../src/panel/modules/text-animate/raster-renderer';
import { selectedReelsStyle } from '../../src/panel/modules/text-animate/state';
import { renderTextAnimateView } from '../../src/panel/modules/text-animate/view';
import type { ToolContext } from '../../src/panel/modules/types';
import transcript from '../fixtures/transcripts/pl-vlog.json';

const bundleSource = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

async function makeContext(interval = 0.3): Promise<ToolContext> {
  const bridge = await createMockBridge({ bundleSource, scenario: reelsScenario as unknown as MockScenario });
  const settings = createSettingsStore(bridge.store, bridge.bus);
  await settings.load();
  const words = ['Zażółć', 'gęślą', 'Łódź', 'świeci'].map((text, i) => ({
    text,
    i,
    start: 1 + i * interval,
    end: 1 + (i + 1) * interval,
    p: 1,
    seg: 0,
  }));
  await bridge.store.writeJson('transcripts/seq-reels.json', { ...transcript, words });
  return {
    ...bridge,
    caps: await bridge.host.call('app.caps'),
    settings,
    busy: {
      run: (_label, fn) => fn(new AbortController().signal, { setProgress() {}, setLabel() {} }),
      cancelCurrent() {},
      isBusy: () => false,
    },
    toast: { show() {}, info() {}, success() {}, warning: vi.fn(), error() {} },
    undo: createUndoHistory(10),
    i18n: createI18n('pl'),
    clock: { now: () => 1_700_000_000_000 },
  };
}

function recordCanvas(gradients = false) {
  const calls: unknown[][] = [];
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    shadowColor: '',
    shadowBlur: 0,
    clearRect() {
      this.shadowColor = '';
      this.shadowBlur = 0;
    },
    save() {},
    restore() {
      this.shadowColor = '';
      this.shadowBlur = 0;
    },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo(...points: number[]) {
      calls.push(['curve', ...points]);
    },
    fill() {
      calls.push(['box', this.fillStyle]);
    },
    translate(x: number, y: number) {
      calls.push(['position', x, y]);
    },
    scale(x: number) {
      calls.push(['scale', x]);
    },
    strokeText(text: string) {
      calls.push(['stroke', text, this.strokeStyle, this.lineWidth, this.shadowColor, this.shadowBlur]);
    },
    fillText(text: string) {
      calls.push(['text', text, this.fillStyle, this.font, this.shadowColor, this.shadowBlur]);
    },
    measureText(text: string) {
      return { width: text.length * 22 };
    },
    ...(gradients
      ? {
          createLinearGradient(...points: number[]) {
            calls.push(['gradient', ...points]);
            return {
              addColorStop(stop: number, color: string) {
                calls.push(['stop', stop, color]);
              },
            };
          },
        }
      : {}),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('');
  return calls;
}

afterEach(() => vi.restoreAllMocks());

const lines = [
  {
    words: [
      { id: 1, text: 'Łódź', keyword: false },
      { id: 2, text: 'świeci', keyword: false },
    ],
  },
];

describe('Reels drawing', () => {
  it('respects explicit editor colors for plain lines passed with a preset', () => {
    const calls = recordCanvas(true);
    const style = getReelsStylePreset('fire-outline')!;
    renderCaptionCardPngBytes({
      style,
      lines: ['Łódź'],
      color: '#AABBCC',
      strokeColor: '#112233',
      fontFamily: 'Georgia',
      fontSizePx: 48,
      width: 1080,
      height: 1920,
    });
    expect(
      calls.some(
        ([op, , fill, font]) =>
          op === 'text' && fill === '#AABBCC' && String(font).includes('48px "Georgia"'),
      ),
    ).toBe(true);
    expect(calls.some(([op, , stroke]) => op === 'stroke' && stroke === '#112233')).toBe(true);
    expect(calls.some(([op]) => op === 'gradient')).toBe(false);
    expect(style.stroke?.color).toBe('#49140F');
  });

  it.each(REELS_STYLE_PRESETS)('$id draws deterministically without a gradient API', (style) => {
    const calls = recordCanvas();
    const canvas = document.createElement('canvas');
    const draw = () => renderReelsPreview(canvas, style, lines, 2);
    draw();
    const first = calls.splice(0);
    draw();
    expect(calls).toEqual(first);
    const [normal, active] = calls.filter(([op]) => op === 'text');
    expect(normal?.[1]).toBe(style.uppercase ? 'ŁÓDŹ' : 'Łódź');
    expect(normal?.[2]).toBe(style.fill);
    expect(String(normal?.[3]).startsWith('italic ')).toBe(Boolean(style.italic));
    expect(String(normal?.[3])).toContain(style.font.family);
    if (style.background) expect(calls).toContainEqual(['box', style.background.color]);
    if (style.outerStroke) {
      const strokes = calls.filter(([op]) => op === 'stroke');
      expect(strokes[0]?.[2]).toBe(style.outerStroke.color);
      expect(strokes[1]?.[2]).toBe(style.stroke?.color);
      expect(strokes[0]?.[3]).toBeGreaterThan(Number(strokes[1]?.[3]));
    }
    const highlight = style.highlight;
    if (highlight.style === 'scale')
      expect(calls.some(([op, x]) => op === 'scale' && Number(x) > 1)).toBe(true);
    if (highlight.style === 'glow') {
      // Outlined words cast the glow on their outermost stroke, preserving a sharp fill.
      const outermost = calls.find(([op, word]) => op === 'stroke' && word === active?.[1]) ?? active;
      expect(outermost?.slice(4)).toEqual([highlight.color, 24]);
    }
    if (highlight.style === 'color' || highlight.style === 'scale') expect(active?.[2]).toBe(highlight.color);
    if (highlight.style === 'box' || highlight.style === 'underline') {
      expect(calls).toContainEqual(['box', highlight.color]);
      expect(calls.some(([op]) => op === 'curve')).toBe(true);
      expect(active?.[2]).not.toBe(highlight.color);
    }
  });

  it('draws a vertical two-stop gradient only on the unaccented word', () => {
    const calls = recordCanvas(true);
    const style = getReelsStylePreset('fire-outline')!;
    renderReelsPreview(document.createElement('canvas'), style, lines, 2);
    const gradient = calls.find(([op]) => op === 'gradient')!;
    expect(gradient[1]).toBeCloseTo(0);
    expect(gradient[2]).toBeLessThan(0);
    expect(gradient[4]).toBeGreaterThan(0);
    expect(calls.filter(([op]) => op === 'stop')).toEqual([
      ['stop', 0, style.gradient?.from],
      ['stop', 1, style.gradient?.to],
    ]);
  });

  it('switches to white lettering on a custom dark box', () => {
    const calls = recordCanvas();
    const base = getReelsStylePreset('boxed-amber')!;
    const style = { ...base, highlight: { ...base.highlight, color: '#000000' } };
    renderReelsPreview(document.createElement('canvas'), style, lines, 2);
    expect(calls.find(([op, word]) => op === 'text' && word === 'świeci')?.[2]).toBe('#FFFFFF');
  });
});

describe('Reels customization and placement', () => {
  it('updates the live canvas without replacing controls and restores preset and individual colors', async () => {
    const ctx = await makeContext();
    const ctrl = createTextAnimateController(ctx);
    const calls = recordCanvas();
    const root = document.createElement('div');
    const draw = () => renderTextAnimateView(root, ctrl, ctx.i18n);
    const unsubscribe = ctrl.subscribe(draw);
    draw();
    expect(root.querySelectorAll('.tx-reels-gallery canvas')).toHaveLength(24);
    expect(root.querySelector('.tx-reels-preview')?.textContent).toBe('Łap każdą chwilę');
    await ctrl.refreshTranscriptStatus();
    expect(root.querySelector('.tx-reels-preview')?.textContent).toContain('Zażółć');
    const change = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
      el.value = value;
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'));
    };
    change(root.querySelectorAll('select')[1]!, 'bold');
    expect(root.querySelectorAll('.tx-reels-preset')).toHaveLength(
      REELS_STYLE_PRESETS.filter((s) => s.category === 'bold').length,
    );
    root.querySelector<HTMLButtonElement>('[data-style-id="fire-outline"]')!.click();
    expect(root.querySelector('.tx-reels-preview')?.textContent).toContain('ZAŻÓŁĆ');
    const sliders = root.querySelectorAll<HTMLInputElement>('input[type=range]');
    const colors = root.querySelectorAll<HTMLInputElement>('input[type=color]');
    const preview = root.querySelector('.tx-reels-preview');
    calls.length = 0;
    change(sliders[0]!, '88');
    change(sliders[1]!, '43');
    change(colors[0]!, '#abc123');
    change(colors[1]!, '#123abc');
    change(root.querySelectorAll('select')[2]!, 'slide-up');
    expect(preview).toBe(root.querySelector('.tx-reels-preview'));
    expect(root.contains(sliders[0]!)).toBe(true);
    expect(calls.some(([op, , y]) => op === 'position' && y === 258)).toBe(true);
    expect(
      calls.some(
        ([op, , fill, font]) => op === 'text' && fill === '#abc123' && String(font).includes('88px'),
      ),
    ).toBe(true);
    expect(calls.some(([op, , , , glow]) => op === 'stroke' && glow === '#123abc')).toBe(true);
    expect(ctrl.getState().reelsOverrides).toEqual({
      fontSizePx: 88,
      yPercent: 43,
      fillColor: '#abc123',
      highlightColor: '#123abc',
      entranceAnimation: 'slide-up',
    });
    root.querySelector<HTMLButtonElement>('.tx-reels-color + button')!.click();
    expect(selectedReelsStyle(ctrl.getState()).gradient).toBeDefined();
    expect(selectedReelsStyle(ctrl.getState()).highlight.color).toBe('#123abc');
    root.querySelectorAll<HTMLButtonElement>('.tx-reels-color + button')[1]!.click();
    expect(selectedReelsStyle(ctrl.getState()).highlight.color).toBe('#FF5E00');
    expect(selectedReelsStyle(ctrl.getState()).font.sizePx).toBe(88);
    ctrl.setReelsFontInPlace('Georgia');
    ctrl.dispatch({ type: 'setReelsUppercase', value: false });
    root.querySelector<HTMLButtonElement>('.tx-reels-gallery + .tx-row button')!.click();
    expect(selectedReelsStyle(ctrl.getState())).toEqual(getReelsStylePreset('fire-outline'));
    unsubscribe();
  });

  it('skips animation on one-frame first states without moving it to later words', async () => {
    const ctx = await makeContext(1 / 30);
    const ctrl = createTextAnimateController(ctx);
    const hostCall = vi.spyOn(ctx.host, 'call');
    ctrl.dispatch({ type: 'setReelsStyle', styleId: 'punch-pop' });
    ctrl.dispatch({ type: 'setReelsWordsPerCard', value: 2 });
    expect(await ctrl.applyReelsCaptions()).toBe(4);
    expect(hostCall.mock.calls.some(([method]) => method === 'param.write')).toBe(false);
    expect(ctx.toast.warning).not.toHaveBeenCalled();
  });

  it('keeps captions replaceable and warns once if Premiere rejects keyframes', async () => {
    const ctx = await makeContext();
    const call = ctx.host.call.bind(ctx.host);
    const ctrl = createTextAnimateController({
      ...ctx,
      host: {
        call(method, ...args) {
          if (method === 'param.write') throw new Error('Keyframes unavailable');
          return call(method, ...args);
        },
      },
    });
    ctrl.dispatch({ type: 'setReelsStyle', styleId: 'punch-pop' });
    ctrl.dispatch({ type: 'setReelsHighlightMode', mode: 'none' });
    ctrl.dispatch({ type: 'setReelsWordsPerCard', value: 2 });
    expect(await ctrl.applyReelsCaptions()).toBe(2);
    expect(ctx.toast.warning).toHaveBeenCalledOnce();
    const run = await ctx.store.readJson<{ clipNodeIds: string[] }>('reels-runs/seq-reels.json', () => ({
      clipNodeIds: [],
    }));
    expect(run.clipNodeIds).toHaveLength(2);
    expect(ctrl.getState().reelsHasPreviousRun).toBe(true);
  });

  it.each(['none', 'pop-in', 'slide-up', 'fade-scale'] as const)(
    'writes %s only on first states through Premiere JSX',
    async (entranceAnimation) => {
      const ctx = await makeContext();
      const ctrl = createTextAnimateController(ctx);
      const calls = recordCanvas();
      ctrl.dispatch({ type: 'setReelsWordsPerCard', value: 2 });
      ctrl.dispatch({ type: 'setReelsHighlightMode', mode: 'active-word' });
      ctrl.dispatch({
        type: 'setReelsOverrides',
        overrides: {
          entranceAnimation,
          fontSizePx: 84,
          yPercent: 50,
          fillColor: '#223355',
          highlightColor: '#55AA33',
        },
      });
      expect(await ctrl.applyReelsCaptions()).toBe(4);
      expect(calls.some(([op, , y]) => op === 'position' && y === 960)).toBe(true);
      const fills = calls.filter(([op]) => op === 'text');
      expect(fills[0]?.[2]).toBe('#55AA33');
      expect(fills[1]?.[2]).toBe('#223355');
      expect(fills[0]?.[3]).toContain('84px');
      expect(ctx.toast.warning).not.toHaveBeenCalled();
      const snapshot = await ctx.host.call('sequence.snapshot', {
        sequenceId: 'seq-reels',
        components: true,
      });
      const clips = snapshot.videoTracks
        .flatMap((track) => track.clips)
        .filter((clip) => clip.name.endsWith('.png'));
      expect(clips).toHaveLength(4);
      for (const [index, clip] of clips.entries()) {
        const params = (clip.components ?? []).flatMap((component) =>
          component.params
            .filter((p) => p.timeVarying)
            .map((p) => ({
              ...clip.ref,
              componentIndex: component.index,
              matchName: component.matchName,
              paramIndex: p.index,
              displayName: p.displayName,
            })),
        );
        if (entranceAnimation === 'none' || index % 2 === 1) {
          expect(params).toEqual([]);
          continue;
        }
        expect(params.map((p) => p.displayName)).toEqual(
          entranceAnimation === 'slide-up' ? ['Position'] : ['Scale', 'Opacity'],
        );
        for (const param of await ctx.host.call('param.read', { params })) {
          expect(param.keys.length).toBeGreaterThan(1);
          const first = param.keys[0]!;
          const last = param.keys.at(-1)!;
          expect(first.ticks).toBe(clip.startTicks);
          expect(BigInt(last.ticks)).toBeLessThan(BigInt(clip.endTicks));
          expect(first.value).not.toEqual(last.value);
          expect(last.value).toEqual(param.param.displayName === 'Position' ? [0.5, 0.5] : 100);
          if (entranceAnimation === 'fade-scale' && param.param.displayName === 'Opacity')
            expect(first.value).toBe(0);
        }
      }
    },
  );
});
