// spec: UI_DESIGN §7.1–§7.4 (CurveEditor, Waveform, FrameCanvas, MiniTimeline)
export type CubicBezierTuple = [number, number, number, number];

export interface CurveEditorProps {
  bezier: CubicBezierTuple;
  speedGraph?: boolean;
  onChange?: (b: CubicBezierTuple) => void;
}

export function createCurveEditor(initial: CurveEditorProps): {
  el: HTMLElement;
  update(next: Partial<CurveEditorProps>): void;
} {
  let props: CurveEditorProps = { ...initial };
  const wrap = document.createElement('div');
  wrap.className = 'tx-card';

  const canvas = document.createElement('canvas');
  canvas.width = 280;
  canvas.height = 180;
  canvas.style.width = '100%';
  canvas.style.height = '180px';
  canvas.style.display = 'block';
  canvas.setAttribute('aria-label', 'Cubic Bezier curve editor');

  const inputsRow = document.createElement('div');
  inputsRow.style.display = 'grid';
  inputsRow.style.gridTemplateColumns = 'repeat(4, 1fr)';
  inputsRow.style.gap = '4px';
  inputsRow.style.marginTop = '8px';

  const numInputs: HTMLInputElement[] = [];
  const labels = ['x1', 'y1', 'x2', 'y2'];
  labels.forEach((lbl, idx) => {
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.step = '0.01';
    inp.className = 'tx-input tx-mono';
    inp.setAttribute('aria-label', lbl);
    inp.addEventListener('change', () => {
      const next: CubicBezierTuple = [...props.bezier] as CubicBezierTuple;
      let v = Number(inp.value);
      if (idx === 0 || idx === 2) v = Math.min(1, Math.max(0, v));
      else v = Math.min(1.5, Math.max(-0.5, v));
      next[idx] = Number(v.toFixed(3));
      props = { ...props, bezier: next };
      paint();
      props.onChange?.(next);
    });
    numInputs.push(inp);
    inputsRow.appendChild(inp);
  });

  wrap.append(canvas, inputsRow);

  const pad = 24;
  const HIT_RADIUS = 18;
  let activeHandle: 1 | 2 | null = null;
  let dragDirty = false;

  const toX = (u: number): number => pad + u * (canvas.width - pad * 2);
  const toY = (y: number): number => pad + (canvas.height - pad * 2) - y * (canvas.height - pad * 2);

  const getCanvasPoint = (ev: { clientX: number; clientY: number }): { cx: number; cy: number } => {
    const rect = canvas.getBoundingClientRect();
    const rw = rect.width > 0 ? rect.width : canvas.width;
    const rh = rect.height > 0 ? rect.height : canvas.height;
    return {
      cx: ((ev.clientX - rect.left) / rw) * canvas.width,
      cy: ((ev.clientY - rect.top) / rh) * canvas.height,
    };
  };

  const fromCanvas = (cx: number, cy: number): [number, number] => {
    const plotW = canvas.width - pad * 2;
    const plotH = canvas.height - pad * 2;
    const u = Math.min(1, Math.max(0, (cx - pad) / plotW));
    const y = Math.min(1.5, Math.max(-0.5, (pad + plotH - cy) / plotH));
    return [Number(u.toFixed(3)), Number(y.toFixed(3))];
  };

  const hitTestHandle = (cx: number, cy: number): 1 | 2 | null => {
    const [x1, y1, x2, y2] = props.bezier;
    const d1 = Math.hypot(cx - toX(x1), cy - toY(y1));
    const d2 = Math.hypot(cx - toX(x2), cy - toY(y2));
    if (d1 <= HIT_RADIUS && d1 <= d2) return 1;
    if (d2 <= HIT_RADIUS) return 2;
    return null;
  };

  canvas.style.touchAction = 'none';

  const paint = (): void => {
    numInputs.forEach((inp, i) => {
      inp.value = String(props.bezier[i] ?? 0);
    });
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const plotW = w - pad * 2;
    const plotH = h - pad * 2;

    // Grid
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const gx = pad + (plotW * g) / 4;
      const gy = pad + (plotH * g) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, pad);
      ctx.lineTo(gx, pad + plotH);
      ctx.moveTo(pad, gy);
      ctx.lineTo(pad + plotW, gy);
      ctx.stroke();
    }

    const [x1, y1, x2, y2] = props.bezier;
    // Handle lines
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.moveTo(toX(0), toY(0));
    ctx.lineTo(toX(x1), toY(y1));
    ctx.moveTo(toX(1), toY(1));
    ctx.lineTo(toX(x2), toY(y2));
    ctx.stroke();

    // Curve
    ctx.strokeStyle = '#e6e6e6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(toX(0), toY(0));
    ctx.bezierCurveTo(toX(x1), toY(y1), toX(x2), toY(y2), toX(1), toY(1));
    ctx.stroke();

    // Handles
    const handles: ReadonlyArray<readonly [1 | 2, number, number]> = [
      [1, x1, y1],
      [2, x2, y2],
    ];
    for (const [id, hx, hy] of handles) {
      const isActive = activeHandle === id;
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(toX(hx), toY(hy), isActive ? 7 : 5, 0, Math.PI * 2);
      ctx.fill();
      if (isActive) {
        ctx.strokeStyle = '#e6e6e6';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  };

  const updateHandleFromEvent = (ev: { clientX: number; clientY: number }): void => {
    if (activeHandle === null) return;
    const { cx, cy } = getCanvasPoint(ev);
    const [nx, ny] = fromCanvas(cx, cy);
    const next: CubicBezierTuple = [...props.bezier] as CubicBezierTuple;
    if (activeHandle === 1) {
      next[0] = nx;
      next[1] = ny;
    } else {
      next[2] = nx;
      next[3] = ny;
    }
    props = { ...props, bezier: next };
    dragDirty = true;
    paint();
  };

  const startDrag = (ev: MouseEvent | PointerEvent, mode: 'pointer' | 'mouse'): void => {
    if (activeHandle !== null) return;
    const { cx, cy } = getCanvasPoint(ev);
    const hit = hitTestHandle(cx, cy);
    if (hit === null) return;
    ev.preventDefault();
    activeHandle = hit;
    dragDirty = false;
    canvas.style.cursor = 'grabbing';
    if (mode === 'pointer' && 'pointerId' in ev) {
      try {
        canvas.setPointerCapture?.(ev.pointerId);
      } catch {
        // Ignore in headless/synthetic PointerEvent environments
      }
    }
    paint();

    const moveEvent = mode === 'pointer' ? 'pointermove' : 'mousemove';
    const upEvent = mode === 'pointer' ? 'pointerup' : 'mouseup';
    const onMove = (m: Event): void => {
      updateHandleFromEvent(m as MouseEvent);
    };
    const finish = (): void => {
      window.removeEventListener(moveEvent, onMove);
      window.removeEventListener(upEvent, finish);
      if (mode === 'pointer') {
        window.removeEventListener('pointercancel', finish);
      }
      const shouldCommit = dragDirty;
      const committed: CubicBezierTuple = [...props.bezier] as CubicBezierTuple;
      activeHandle = null;
      dragDirty = false;
      canvas.style.cursor = 'default';
      paint();
      if (shouldCommit) {
        props.onChange?.(committed);
      }
    };
    window.addEventListener(moveEvent, onMove);
    window.addEventListener(upEvent, finish);
    if (mode === 'pointer') {
      window.addEventListener('pointercancel', finish);
    }
  };

  canvas.addEventListener('pointerdown', (ev) => startDrag(ev, 'pointer'));
  canvas.addEventListener('mousedown', (ev) => startDrag(ev, 'mouse'));
  canvas.addEventListener('mousemove', (ev) => {
    if (activeHandle !== null) return;
    const { cx, cy } = getCanvasPoint(ev);
    canvas.style.cursor = hitTestHandle(cx, cy) !== null ? 'grab' : 'default';
  });

  paint();
  return {
    el: wrap,
    update(next) {
      props = { ...props, ...next };
      paint();
    },
  };
}

export interface WaveformRegion {
  startSec: number;
  endSec: number;
  kind: 'silence' | 'breath' | 'hit';
  kept?: boolean;
}

export interface WaveformProps {
  durationSec: number;
  envelopeDb: readonly number[];
  thresholdDb?: number;
  regions?: readonly WaveformRegion[];
  playheadSec?: number;
  onSeek?: (sec: number) => void;
}

export function createWaveform(initial: WaveformProps): {
  el: HTMLElement;
  update(next: Partial<WaveformProps>): void;
} {
  let props = { ...initial };
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 140;
  canvas.style.width = '100%';
  canvas.style.height = '140px';
  canvas.style.display = 'block';
  canvas.setAttribute('aria-label', 'Audio waveform preview');

  const paint = (): void => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Shaded cut/breath/hit regions overlay
    const dur = Math.max(0.01, props.durationSec);
    for (const r of props.regions ?? []) {
      const x0 = Math.max(0, Math.min(w, (r.startSec / dur) * w));
      const x1 = Math.max(0, Math.min(w, (r.endSec / dur) * w));
      const rw = Math.max(1, x1 - x0);
      if (r.kept) {
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.strokeRect(x0, 0, rw, h);
      } else {
        ctx.fillStyle =
          r.kind === 'breath'
            ? 'rgba(56,189,248,0.35)'
            : r.kind === 'hit'
              ? 'rgba(245,158,11,0.35)'
              : 'rgba(239,68,68,0.35)';
        ctx.fillRect(x0, 0, rw, h);
      }
    }

    // Envelope mirrored
    const env = props.envelopeDb;
    const mid = h / 2;
    if (env.length > 0) {
      ctx.fillStyle = 'rgba(179,179,179,0.75)';
      for (let x = 0; x < w; x++) {
        const idx = Math.floor((x / w) * env.length);
        const db = env[idx] ?? -60;
        const norm = Math.max(0, Math.min(1, (db + 60) / 60));
        const barH = norm * (h * 0.45);
        ctx.fillRect(x, mid - barH, 1, barH * 2);
      }
    }

    // Horizontal dashed threshold line (mirrored around center axis)
    if (props.thresholdDb !== undefined) {
      const threshNorm = Math.max(0, Math.min(1, (props.thresholdDb + 60) / 60));
      const threshOffset = threshNorm * (h * 0.45);
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, mid - threshOffset);
      ctx.lineTo(w, mid - threshOffset);
      if (threshOffset > 0.5) {
        ctx.moveTo(0, mid + threshOffset);
        ctx.lineTo(w, mid + threshOffset);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Playhead
    if (props.playheadSec !== undefined && props.durationSec > 0) {
      const px = (props.playheadSec / props.durationSec) * w;
      ctx.strokeStyle = '#e6e6e6';
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
  };

  canvas.addEventListener('click', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    props.onSeek?.(frac * props.durationSec);
  });

  paint();
  return {
    el: canvas,
    update(next) {
      props = { ...props, ...next };
      paint();
    },
  };
}

export interface FrameCanvasProps {
  width?: number;
  height?: number;
  box?: { x: number; y: number; w: number; h: number };
  point?: [number, number];
  guides?: boolean;
  onBoxChange?: (box: { x: number; y: number; w: number; h: number }) => void;
  onPointChange?: (pt: [number, number]) => void;
}

export function createFrameCanvas(initial: FrameCanvasProps): {
  el: HTMLElement;
  update(next: Partial<FrameCanvasProps>): void;
} {
  let props = { ...initial };
  const canvas = document.createElement('canvas');
  canvas.width = initial.width ?? 480;
  canvas.height = initial.height ?? 270;
  canvas.style.width = '100%';
  canvas.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
  canvas.style.display = 'block';
  canvas.setAttribute('aria-label', 'Frame preview canvas');

  const paint = (): void => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(0, 0, w, h);

    if (props.guides !== false) {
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
    }

    if (props.box) {
      const { x, y, w: bw, h: bh } = props.box;
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.strokeRect(x * w, y * h, bw * w, bh * h);
    }

    if (props.point) {
      const [px, py] = props.point;
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px * w, py * h, 6, 0, Math.PI * 2);
      ctx.stroke();
    }
  };

  canvas.addEventListener('click', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
    const onPoint = props.onPointChange;
    const onBox = props.onBoxChange;
    if (onPoint) {
      props = { ...props, point: [nx, ny] };
      paint();
      onPoint([nx, ny]);
    } else if (onBox && props.box) {
      const bw = props.box.w;
      const bh = props.box.h;
      const next = {
        x: Math.max(0, Math.min(1 - bw, nx - bw / 2)),
        y: Math.max(0, Math.min(1 - bh, ny - bh / 2)),
        w: bw,
        h: bh,
      };
      props = { ...props, box: next };
      paint();
      onBox(next);
    }
  });

  paint();
  return {
    el: canvas,
    update(next) {
      props = { ...props, ...next };
      paint();
    },
  };
}
