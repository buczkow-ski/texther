// spec: UI_DESIGN §6 (Select, TimecodeField, ColorField, Notice, EmptyState, Stepper, Progress, Modal, Tile, ShortcutRecorder)
import { parseAccelerator } from '../../core/input/accelerator';
import { type FrameRate } from '../../core/time/framerate';
import { parseTimecode, ticksToTimecode } from '../../core/time/timecode';
import { createIconElement, type IconName } from '../icons/icons';
import { createButton, type ComponentHandle } from './controls';

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  options: readonly SelectOption[];
  value: string;
  ariaLabel: string;
  onChange?: (val: string) => void;
}

export function createSelect(initial: SelectProps): ComponentHandle<SelectProps> {
  let props = { ...initial };
  const sel = document.createElement('select');
  sel.className = 'tx-select';

  const render = (): void => {
    sel.setAttribute('aria-label', props.ariaLabel);
    sel.innerHTML = '';
    for (const o of props.options) {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (o.value === props.value) opt.selected = true;
      sel.appendChild(opt);
    }
  };
  sel.addEventListener('change', () => {
    props = { ...props, value: sel.value };
    props.onChange?.(sel.value);
  });
  render();
  return {
    el: sel,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}

export interface TimecodeFieldProps {
  ticks: bigint;
  frameRate: FrameRate;
  ariaLabel: string;
  onChange?: (ticks: bigint) => void;
}

export function createTimecodeField(initial: TimecodeFieldProps): ComponentHandle<TimecodeFieldProps> {
  let props = { ...initial };
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'tx-input tx-mono';

  const render = (): void => {
    input.setAttribute('aria-label', props.ariaLabel);
    input.value = ticksToTimecode(props.ticks, props.frameRate);
  };

  input.addEventListener('change', () => {
    const parsed = parseTimecode(input.value, props.frameRate);
    if (parsed.ok) {
      props = { ...props, ticks: parsed.value };
      render();
      props.onChange?.(parsed.value);
    } else {
      render();
    }
  });

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      const delta = (ev.key === 'ArrowUp' ? 1n : -1n) * props.frameRate.ticksPerFrame;
      const next = props.ticks + delta < 0n ? 0n : props.ticks + delta;
      props = { ...props, ticks: next };
      render();
      props.onChange?.(next);
    }
  });

  render();
  return {
    el: input,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}

export interface NoticeProps {
  kind: 'info' | 'warn' | 'error' | 'helper';
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function createNotice(initial: NoticeProps): ComponentHandle<NoticeProps> {
  let props = { ...initial };
  const el = document.createElement('div');
  el.setAttribute('role', 'status');

  const render = (): void => {
    el.className = `tx-notice tx-notice--${props.kind}`;
    el.innerHTML = '';
    const iconName: IconName =
      props.kind === 'error' ? 'error' : props.kind === 'warn' ? 'warning' : props.kind === 'helper' ? 'helper' : 'info';
    el.appendChild(createIconElement(iconName, 16));
    const txt = document.createElement('div');
    txt.className = 'tx-notice__text';
    txt.textContent = props.text;
    el.appendChild(txt);
    if (props.actionLabel) {
      const btn = createButton({
        label: props.actionLabel,
        variant: 'secondary',
        ...(props.onAction ? { onClick: props.onAction } : {}),
      });
      el.appendChild(btn.el);
    }
  };
  render();
  return {
    el,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}

export interface EmptyStateProps {
  icon: IconName;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function createEmptyState(initial: EmptyStateProps): ComponentHandle<EmptyStateProps> {
  let props = { ...initial };
  const el = document.createElement('div');
  el.className = 'tx-empty';

  const render = (): void => {
    el.innerHTML = '';
    el.appendChild(createIconElement(props.icon, 40));
    const h = document.createElement('h3');
    h.className = 'tx-display';
    h.textContent = props.title;
    const p = document.createElement('p');
    p.textContent = props.body;
    el.append(h, p);
    if (props.actionLabel) {
      el.appendChild(
        createButton({
          label: props.actionLabel,
          variant: 'primary',
          ...(props.onAction ? { onClick: props.onAction } : {}),
        }).el,
      );
    }
  };
  render();
  return {
    el,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}

export interface StepperProps {
  steps: readonly string[];
  current: number;
  onSelect?: (index: number) => void;
}

export function createStepper(initial: StepperProps): ComponentHandle<StepperProps> {
  let props = { ...initial };
  const el = document.createElement('nav');
  el.className = 'tx-stepper';

  const render = (): void => {
    el.innerHTML = '';
    props.steps.forEach((label, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tx-stepper__step';
      const st = idx < props.current ? 'done' : idx === props.current ? 'current' : 'future';
      btn.dataset['state'] = st;
      btn.setAttribute('aria-current', idx === props.current ? 'step' : 'false');
      btn.textContent = `${idx + 1}. ${label}`;
      btn.addEventListener('click', () => props.onSelect?.(idx));
      el.appendChild(btn);
    });
  };
  render();
  return {
    el,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}

export interface ProgressProps {
  value: number; // 0..1
  label?: string;
}

export function createProgress(initial: ProgressProps): ComponentHandle<ProgressProps> {
  let props = { ...initial };
  const el = document.createElement('div');
  el.className = 'tx-progress';
  const lbl = document.createElement('div');
  lbl.className = 'tx-caption';
  const track = document.createElement('div');
  track.className = 'tx-progress__track';
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  const fill = document.createElement('div');
  fill.className = 'tx-progress__fill';
  track.appendChild(fill);
  el.append(lbl, track);

  const render = (): void => {
    const pct = Math.max(0, Math.min(100, Math.round(props.value * 100)));
    track.setAttribute('aria-valuenow', String(pct));
    fill.style.width = `${pct}%`;
    lbl.textContent = props.label ?? '';
    lbl.style.display = props.label ? '' : 'none';
  };
  render();
  return {
    el,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}

export interface ModalProps {
  title: string;
  body: HTMLElement;
  footer?: HTMLElement;
  closeLabel?: string;
  onClose: () => void;
}

export function openModal(props: ModalProps): {
  close(): void;
  el: HTMLElement;
  setTitle(title: string, closeLabel?: string): void;
} {
  const backdrop = document.createElement('div');
  backdrop.className = 'tx-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', props.title);

  const dialog = document.createElement('div');
  dialog.className = 'tx-modal';

  const header = document.createElement('div');
  header.className = 'tx-modal__header';
  const titleEl = document.createElement('h2');
  titleEl.className = 'tx-title';
  titleEl.textContent = props.title;
  const closeBtn = createButton({
    icon: 'x',
    variant: 'ghost',
    ariaLabel: props.closeLabel ?? 'Close',
    onClick: () => close(),
  });
  header.append(titleEl, closeBtn.el);

  const bodyWrap = document.createElement('div');
  bodyWrap.className = 'tx-modal__body';
  bodyWrap.appendChild(props.body);

  dialog.append(header, bodyWrap);
  if (props.footer) {
    props.footer.classList.add('tx-modal__footer');
    dialog.appendChild(props.footer);
  }
  backdrop.appendChild(dialog);

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      close();
    }
  };
  const close = (): void => {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
    props.onClose();
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });
  window.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);

  return {
    close,
    el: backdrop,
    setTitle(nextTitle: string, nextCloseLabel?: string) {
      titleEl.textContent = nextTitle;
      backdrop.setAttribute('aria-label', nextTitle);
      if (nextCloseLabel !== undefined) {
        closeBtn.update({ ariaLabel: nextCloseLabel });
      }
    },
  };
}

export interface ShortcutRecorderProps {
  value: string;
  ariaLabel: string;
  recordingLabel?: string;
  onChange?: (canonical: string) => void;
}

export function createShortcutRecorder(initial: ShortcutRecorderProps): ComponentHandle<ShortcutRecorderProps> {
  let props = { ...initial };
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tx-input tx-mono';
  let recording = false;

  const render = (): void => {
    btn.setAttribute('aria-label', props.ariaLabel);
    btn.textContent = recording ? (props.recordingLabel ?? 'Press keys…') : props.value || '—';
  };

  btn.addEventListener('click', () => {
    recording = !recording;
    render();
  });

  btn.addEventListener('keydown', (ev) => {
    if (!recording) return;
    ev.preventDefault();
    if (ev.key === 'Escape') {
      recording = false;
      render();
      return;
    }
    const parts: string[] = [];
    if (ev.ctrlKey) parts.push('Ctrl');
    if (ev.altKey) parts.push('Alt');
    if (ev.shiftKey) parts.push('Shift');
    if (ev.metaKey) parts.push('Cmd');
    const key = ev.key === ' ' ? 'Space' : ev.key.length === 1 ? ev.key.toUpperCase() : ev.key;
    parts.push(key);
    const parsed = parseAccelerator(parts.join('+'));
    if (parsed.ok) {
      recording = false;
      props = { ...props, value: parsed.value.canonical };
      render();
      props.onChange?.(parsed.value.canonical);
    }
  });

  render();
  return {
    el: btn,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}
