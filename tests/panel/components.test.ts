// spec: UI_DESIGN §6, FEATURES §P.4, §P.5 (Panel component & Busy Indicator tests)
// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createMockEventBus } from '../../src/bridge/mock/mock-bus';
import { STANDARD_FRAME_RATES } from '../../src/core/time/framerate';
import { createCurveEditor, createWaveform } from '../../src/panel/components/canvases';
import { createButton, createSegmented, createSlider, createToggle } from '../../src/panel/components/controls';
import { createSelect, createShortcutRecorder, createTimecodeField, openModal } from '../../src/panel/components/overlays';
import { createI18n } from '../../src/panel/i18n/index';
import { createBusyIndicator } from '../../src/panel/shell/busy-indicator';
import { createToastHost } from '../../src/panel/shell/toasts';

describe('panel UI components', () => {
  it('Button invokes onClick and respects disabled state', () => {
    const onClick = vi.fn();
    const btn = createButton({ label: 'Run', variant: 'primary', onClick });
    btn.el.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    btn.update({ disabled: true });
    btn.el.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('Segmented updates aria-selected and fires onChange', () => {
    const onChange = vi.fn();
    const seg = createSegmented({
      value: 'a',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
      onChange,
    });
    const buttons = seg.el.querySelectorAll('button');
    expect(buttons[0]?.getAttribute('aria-selected')).toBe('true');
    buttons[1]?.click();
    expect(onChange).toHaveBeenCalledWith('b');
    expect(seg.el.querySelectorAll('button')[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('Toggle switches checked state on click', () => {
    const onChange = vi.fn();
    const tog = createToggle({ label: 'Enable', checked: false, onChange });
    tog.el.querySelector('button')?.click();
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('Slider defaults to commitOnChange=true (including label hot-scrub) and supports commitOnChange=false opt-in', () => {
    const onCommit = vi.fn();
    const slDefault = createSlider({ label: 'Words', min: 1, max: 6, value: 3, onChange: onCommit });
    const input = slDefault.el.querySelector('input')!;
    input.value = '5';
    input.dispatchEvent(new Event('input'));
    expect(onCommit).not.toHaveBeenCalled();
    expect(slDefault.el.querySelector('.tx-hot-number')?.textContent).toBe('5');
    input.dispatchEvent(new Event('change'));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(5);

    // Label hot-scrub updates readout on mousemove and commits once on mouseup
    const onScrub = vi.fn();
    const slScrub = createSlider({ label: 'Gain', min: -20, max: 20, value: 0, unit: ' dB', onChange: onScrub });
    const lbl = slScrub.el.querySelector('.tx-slider__label') as HTMLElement;
    lbl.dispatchEvent(new MouseEvent('mousedown', { clientX: 100 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 112 }));
    expect(slScrub.el.querySelector('.tx-hot-number')?.textContent).toBe('3 dB');
    expect(onScrub).not.toHaveBeenCalled();
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 120 }));
    expect(slScrub.el.querySelector('.tx-hot-number')?.textContent).toBe('5 dB');
    expect(onScrub).not.toHaveBeenCalled();
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 120 }));
    expect(onScrub).toHaveBeenCalledTimes(1);
    expect(onScrub).toHaveBeenCalledWith(5);

    // Explicit commitOnChange: false fires immediately on input
    const onImmediate = vi.fn();
    const slImm = createSlider({
      label: 'Gain',
      min: -20,
      max: 20,
      value: 0,
      unit: ' dB',
      commitOnChange: false,
      onChange: onImmediate,
    });
    const input2 = slImm.el.querySelector('input')!;
    input2.value = '6';
    input2.dispatchEvent(new Event('input'));
    expect(onImmediate).toHaveBeenCalledWith(6);
  });

  it('Select & TimecodeField emit changes', () => {
    const onSel = vi.fn();
    const sel = createSelect({
      ariaLabel: 'Model',
      value: 'fast',
      options: [
        { value: 'fast', label: 'Fast' },
        { value: 'precise', label: 'Precise' },
      ],
      onChange: onSel,
    });
    (sel.el as HTMLSelectElement).value = 'precise';
    sel.el.dispatchEvent(new Event('change'));
    expect(onSel).toHaveBeenCalledWith('precise');

    const fps24 = STANDARD_FRAME_RATES['24']!;
    const onTc = vi.fn();
    const tc = createTimecodeField({ ticks: 0n, frameRate: fps24, ariaLabel: 'TC', onChange: onTc });
    tc.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(onTc).toHaveBeenCalledWith(fps24.ticksPerFrame);
  });

  it('Modal closes on Escape and supports localized labels, and ShortcutRecorder uses recordingLabel', () => {
    const onClose = vi.fn();
    const body = document.createElement('div');
    body.textContent = 'Body';
    const modal = openModal({ title: 'Test', body, closeLabel: 'Zamknij', onClose });
    expect(document.querySelector('.tx-modal')).not.toBeNull();
    const closeBtn = modal.el.querySelector('.tx-modal__header button') as HTMLButtonElement;
    expect(closeBtn.getAttribute('aria-label')).toBe('Zamknij');
    modal.setTitle('Ustawienia', 'Zamknij okno');
    expect(modal.el.querySelector('.tx-modal__header .tx-title')?.textContent).toBe('Ustawienia');
    expect(closeBtn.getAttribute('aria-label')).toBe('Zamknij okno');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.tx-modal')).toBeNull();

    const rec = createShortcutRecorder({
      value: 'Ctrl+K',
      ariaLabel: 'Shortcut',
      recordingLabel: 'Naciśnij klawisze…',
    });
    rec.el.click();
    expect(rec.el.textContent).toBe('Naciśnij klawisze…');
  });

  it('CurveEditor drags both Bezier control handles live and commits on mouseup/pointerup', () => {
    const onChange = vi.fn();
    const ed = createCurveEditor({ bezier: [0.25, 0.1, 0.75, 0.9], onChange });
    const canvas = ed.el.querySelector('canvas')!;
    canvas.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 280,
        bottom: 180,
        width: 280,
        height: 180,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const inputs = [...ed.el.querySelectorAll('input')] as HTMLInputElement[];

    // Handle 1 at (0.25, 0.1) -> canvas x = 24 + 0.25*232 = 82, y = 24 + 132 - 0.1*132 = 142.8
    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: 82, clientY: 143 }));
    // Move handle 1 to x=0.5 (140), y=0.5 (90)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 140, clientY: 90 }));
    expect(Number(inputs[0]!.value)).toBeCloseTo(0.5, 2);
    expect(Number(inputs[1]!.value)).toBeCloseTo(0.5, 2);
    expect(onChange).not.toHaveBeenCalled();

    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 140, clientY: 90 }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const firstCommit = onChange.mock.calls[0]![0] as [number, number, number, number];
    expect(firstCommit[0]).toBeCloseTo(0.5, 2);
    expect(firstCommit[1]).toBeCloseTo(0.5, 2);

    // Handle 2 at (0.75, 0.9) -> canvas x = 24 + 0.75*232 = 198, y = 24 + 132 - 0.9*132 = 37.2
    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: 198, clientY: 37 }));
    // Move handle 2 to x=0.9 (232.8), y=1.0 (24)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 233, clientY: 24 }));
    expect(Number(inputs[2]!.value)).toBeCloseTo(0.9, 1);
    expect(Number(inputs[3]!.value)).toBeCloseTo(1, 2);
    expect(onChange).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 233, clientY: 24 }));
    expect(onChange).toHaveBeenCalledTimes(2);
    const secondCommit = onChange.mock.calls[1]![0] as [number, number, number, number];
    expect(secondCommit[2]).toBeCloseTo(0.9, 1);
    expect(secondCommit[3]).toBeCloseTo(1, 2);
  });

  it('Waveform renders shaded silence regions and dashed thresholdDb lines', () => {
    const mockCtx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
    };
    const getCtxSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D);

    try {
      const wf = createWaveform({
        durationSec: 10,
        envelopeDb: [-40, -12, -55, -8],
        thresholdDb: -30,
        regions: [
          { startSec: 2, endSec: 4, kind: 'silence' },
          { startSec: 6, endSec: 7, kind: 'breath' },
        ],
      });
      expect(wf.el.tagName).toBe('CANVAS');
      // Shaded silence region [2s..4s] on 480px canvas -> x0=96, width=96, height=140
      expect(mockCtx.fillRect).toHaveBeenCalledWith(96, 0, 96, 140);
      // Breath region [6s..7s] -> x0=288, width=48, height=140
      expect(mockCtx.fillRect).toHaveBeenCalledWith(288, 0, 48, 140);
      // Dashed thresholdDb line rendered
      expect(mockCtx.setLineDash).toHaveBeenCalledWith([4, 4]);
      // Threshold at -30 dB => norm = 0.5 => offset = 0.5 * (140 * 0.45) = 31.5 around mid=70
      expect(mockCtx.moveTo).toHaveBeenCalledWith(0, 70 - 31.5);
      expect(mockCtx.lineTo).toHaveBeenCalledWith(480, 70 - 31.5);
      expect(mockCtx.moveTo).toHaveBeenCalledWith(0, 70 + 31.5);
      expect(mockCtx.lineTo).toHaveBeenCalledWith(480, 70 + 31.5);
    } finally {
      getCtxSpy.mockRestore();
    }
  });

  it('BusyIndicator tracks concurrent runs without overwriting AbortController or hiding banner early', async () => {
    const appEl = document.createElement('div');
    const bus = createMockEventBus(false);
    const toast = createToastHost(bus);
    const busy = createBusyIndicator({ appEl, bus, toast: toast.controller, i18n: createI18n('en'), initialMode: 'banner' });

    let resolveA!: () => void;
    let resolveB!: () => void;
    let signalA!: AbortSignal;
    let signalB!: AbortSignal;

    const runA = busy.controller.run('Task A', (sig) => {
      signalA = sig;
      return new Promise<string>((res) => {
        resolveA = () => res('A');
      });
    });

    expect(busy.controller.isBusy()).toBe(true);
    expect(busy.bannerEl.style.display).toBe('');
    expect(busy.bannerEl.textContent).toContain('Task A');

    const runB = busy.controller.run('Task B', (sig) => {
      signalB = sig;
      return new Promise<string>((res) => {
        resolveB = () => res('B');
      });
    });

    expect(busy.controller.isBusy()).toBe(true);
    expect(busy.bannerEl.textContent).toContain('Task B');

    // Cancelling current aborts only Task B, leaving Task A's signal untouched
    busy.controller.cancelCurrent();
    expect(signalB.aborted).toBe(true);
    expect(signalA.aborted).toBe(false);

    // Finishing Task B keeps banner visible for Task A
    resolveB();
    expect(await runB).toBe('B');
    expect(busy.controller.isBusy()).toBe(true);
    expect(busy.bannerEl.style.display).toBe('');
    expect(busy.bannerEl.textContent).toContain('Task A');

    // Finishing Task A hides the banner
    resolveA();
    expect(await runA).toBe('A');
    expect(busy.controller.isBusy()).toBe(false);
    expect(busy.bannerEl.style.display).toBe('none');

    busy.destroy();
    toast.destroy();
  });

  it('ToastHost localizes Copy detail and falls back to execCommand when clipboard.writeText rejects', async () => {
    const bus = createMockEventBus(false);
    const toast = createToastHost(bus, 4000, createI18n('pl'));
    document.body.appendChild(toast.el);

    const execMock = vi.fn().mockReturnValue(true);
    const origExec = document.execCommand;
    document.execCommand = execMock;
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('Clipboard denied')) },
    });

    try {
      toast.controller.error('Błąd', 'Opis', 'STACK_TRACE_DETAIL');
      const copyBtn = toast.el.querySelector('button') as HTMLButtonElement;
      expect(copyBtn.textContent).toBe('Kopiuj szczegóły');
      copyBtn.click();
      await vi.waitFor(() => {
        expect(execMock).toHaveBeenCalledWith('copy');
      });
    } finally {
      document.execCommand = origExec;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: origClipboard });
      toast.destroy();
      toast.el.remove();
    }
  });

  it('BusyIndicator switches between off, banner, and glow modes', async () => {
    const appEl = document.createElement('div');
    const bus = createMockEventBus(false);
    const toast = createToastHost(bus);
    const busy = createBusyIndicator({ appEl, bus, toast: toast.controller, i18n: createI18n('en'), initialMode: 'banner' });

    busy.renderState({ active: true, label: 'Working', progress: 0.5, cancellable: true, owner: 'system' });
    expect(busy.bannerEl.style.display).toBe('');
    expect(appEl.classList.contains('tx-app--busy-glow')).toBe(false);

    busy.setMode('glow');
    expect(busy.bannerEl.style.display).toBe('none');
    expect(appEl.classList.contains('tx-app--busy-glow')).toBe(true);

    busy.setMode('off');
    expect(appEl.classList.contains('tx-app--busy-glow')).toBe(false);
    expect(busy.bannerEl.style.display).toBe('none');

    busy.destroy();
    toast.destroy();
  });
});
