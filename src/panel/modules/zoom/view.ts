// spec: FEATURES §14 (Zoom & Infinity Zoom DOM view)
import { createFrameCanvas } from '../../components/canvases';
import { createButton, createSegmented, createSlider, createToggle } from '../../components/controls';
import { type I18n } from '../../i18n/index';
import { type ZoomController } from './controller';
import { type ZoomBoxNorm } from './state';

function paintTransparentBoxOverlay(canvas: HTMLCanvasElement, box: ZoomBoxNorm): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  for (const f of [1 / 3, 2 / 3]) {
    ctx.beginPath();
    ctx.moveTo(w * f, 0);
    ctx.lineTo(w * f, h);
    ctx.moveTo(0, h * f);
    ctx.lineTo(w, h * f);
    ctx.stroke();
  }

  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2;
  ctx.strokeRect(box.x * w, box.y * h, box.w * w, box.h * h);
}

export function renderZoomView(container: HTMLElement, ctrl: ZoomController, i18n: I18n): void {
  const s = ctrl.getState();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-zoom';

  root.appendChild(
    createSegmented<'zoom' | 'infinity'>({
      value: s.mode,
      accent: true,
      options: [
        { value: 'zoom', label: i18n.t('zoom.title') },
        { value: 'infinity', label: i18n.t('zoom.infinity') },
      ],
      onChange: (mode) => ctrl.dispatch({ type: 'setMode', mode }),
    }).el,
  );

  root.appendChild(
    createSegmented<'in' | 'out'>({
      value: s.direction,
      options: [
        { value: 'in', label: i18n.t('zoom.directionIn') },
        { value: 'out', label: i18n.t('zoom.directionOut') },
      ],
      onChange: (direction) => ctrl.dispatch({ type: 'setDirection', direction }),
    }).el,
  );

  const previewWrap = document.createElement('div');
  previewWrap.className = 'tx-tool-zoom__preview';

  const frameCanvas = createFrameCanvas({
    width: 320,
    height: 180,
    box: s.box,
    onBoxChange: (box) => ctrl.dispatch({ type: 'setBox', box }),
  });

  if (s.frameDataUrl) {
    const img = document.createElement('img');
    img.className = 'tx-tool-zoom__frame-img';
    img.src = s.frameDataUrl;
    img.alt = '';
    previewWrap.appendChild(img);
    frameCanvas.el.classList.add('tx-tool-zoom__canvas-overlay');
    if (frameCanvas.el instanceof HTMLCanvasElement) {
      paintTransparentBoxOverlay(frameCanvas.el, s.box);
    }
  }
  previewWrap.appendChild(frameCanvas.el);
  root.appendChild(previewWrap);

  root.appendChild(
    createSlider({
      label: i18n.t('zoom.frames'),
      min: 2,
      max: 60,
      value: s.durationFrames,
      unit: 'f',
      onChange: (frames) => ctrl.dispatch({ type: 'setDurationFrames', frames }),
    }).el,
  );

  root.appendChild(
    createToggle({
      label: i18n.t('zoom.autoSfx'),
      checked: s.autoSfx,
      onChange: (enabled) => ctrl.dispatch({ type: 'setAutoSfx', enabled }),
    }).el,
  );

  if (s.autoSfx) {
    const status = document.createElement('div');
    status.className = 'tx-tool-zoom__sfx-status';
    status.setAttribute('role', 'status');
    const counts = document.createElement('span');
    counts.textContent = i18n.t('common.loading');
    if (s.sfxCounts) {
      const label = i18n.t('zoom.sfxCounts', s.sfxCounts);
      // Older locale catalogs may predate the SFX pack.
      counts.textContent =
        label === 'zoom.sfxCounts'
          ? `${i18n.t('tab.library')} ${s.sfxCounts.bundled} · ${i18n.t('library.user')} ${s.sfxCounts.custom}`
          : label;
    }
    status.appendChild(counts);
    if (s.lastSfxName) {
      const last = document.createElement('span');
      last.className = 'tx-tool-zoom__sfx-last';
      const label = i18n.t('zoom.sfxLast', { name: s.lastSfxName });
      last.textContent = label === 'zoom.sfxLast' ? s.lastSfxName : label;
      last.title = last.textContent;
      status.appendChild(last);
    }
    root.appendChild(status);
  }

  const actions = document.createElement('div');
  actions.className = 'tx-row tx-tool-zoom__actions';
  actions.appendChild(
    createButton({
      label: i18n.t('zoom.snapFrame'),
      variant: 'secondary',
      disabled: s.busy,
      onClick: () => {
        void ctrl.snapFrame().catch(() => {});
      },
    }).el,
  );
  actions.appendChild(
    createButton({
      label: i18n.t('zoom.apply'),
      variant: 'primary',
      loading: s.busy,
      onClick: () => {
        void ctrl.applyZoom().catch(() => {});
      },
    }).el,
  );
  root.appendChild(actions);

  container.appendChild(root);
}
