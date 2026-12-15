// spec: FEATURES §13 (Tracker tab DOM view)
import { createFrameCanvas } from '../../components/canvases';
import { createButton, createSegmented, createSlider } from '../../components/controls';
import { type I18n } from '../../i18n/index';
import { type TrackerController } from './controller';
import { type TrackerMode } from './state';

function paintTransparentPointOverlay(canvas: HTMLCanvasElement, point: readonly [number, number]): void {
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

  const [px, py] = point;
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(px * w, py * h, 6, 0, Math.PI * 2);
  ctx.stroke();
}

export function renderTrackerView(container: HTMLElement, ctrl: TrackerController, i18n: I18n): void {
  const s = ctrl.getState();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-tracker';

  root.appendChild(
    createSegmented<TrackerMode>({
      value: s.mode,
      accent: true,
      options: [
        { value: 'point', label: i18n.t('tracker.modePoint') },
        { value: 'stabilize', label: i18n.t('tracker.modeStabilize') },
        { value: 'planar', label: i18n.t('tracker.modePlanar') },
      ],
      onChange: (mode) => ctrl.dispatch({ type: 'setMode', mode }),
    }).el,
  );

  const previewWrap = document.createElement('div');
  previewWrap.className = 'tx-tool-tracker__preview';

  const frameCanvas = createFrameCanvas({
    width: 320,
    height: 180,
    point: s.point,
    onPointChange: (point) => ctrl.dispatch({ type: 'setPoint', point }),
  });

  if (s.frameDataUrl) {
    const img = document.createElement('img');
    img.className = 'tx-tool-tracker__frame-img';
    img.src = s.frameDataUrl;
    img.alt = '';
    previewWrap.appendChild(img);
    frameCanvas.el.classList.add('tx-tool-tracker__canvas-overlay');
    if (frameCanvas.el instanceof HTMLCanvasElement) {
      paintTransparentPointOverlay(frameCanvas.el, s.point);
    }
  }
  previewWrap.appendChild(frameCanvas.el);
  root.appendChild(previewWrap);

  root.appendChild(
    createSlider({
      label: i18n.t('tracker.smoothing'),
      min: 1,
      max: 15,
      step: 2,
      value: s.smoothing,
      onChange: (smoothing) => ctrl.dispatch({ type: 'setSmoothing', smoothing }),
    }).el,
  );

  if (s.mode === 'stabilize') {
    root.appendChild(
      createSlider({
        label: i18n.t('tracker.maxZoom'),
        min: 100,
        max: 200,
        step: 5,
        value: s.maxZoomPct,
        unit: '%',
        onChange: (maxZoomPct) => ctrl.dispatch({ type: 'setMaxZoomPct', maxZoomPct }),
      }).el,
    );
  }

  const actions = document.createElement('div');
  actions.className = 'tx-row tx-tool-tracker__actions';
  actions.appendChild(
    createButton({
      label: i18n.t('tracker.loadFrame'),
      variant: 'secondary',
      disabled: s.busy,
      onClick: () => {
        void ctrl.loadFrame().catch(() => {});
      },
    }).el,
  );
  actions.appendChild(
    createButton({
      label: i18n.t('tracker.run'),
      variant: 'primary',
      loading: s.busy,
      onClick: () => {
        void ctrl.runTrack().catch(() => {});
      },
    }).el,
  );
  root.appendChild(actions);

  if (s.trackedFrameCount > 0) {
    const status = document.createElement('span');
    status.className = 'tx-caption';
    status.textContent = i18n.t('tracker.framesCount', { count: s.trackedFrameCount });
    root.appendChild(status);
  }

  container.appendChild(root);
}
