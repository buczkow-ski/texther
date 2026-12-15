// spec: UI_DESIGN §6 (Button, IconButton, Segmented, Toggle, Checkbox, Slider, HotNumber, Kbd, Badge)
import { createIconElement, type IconName } from '../icons/icons';

export interface ComponentHandle<P> {
  el: HTMLElement;
  update(props: Partial<P>): void;
}

export interface ButtonProps {
  label?: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: IconName;
  ariaLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  onClick?: (ev: MouseEvent) => void;
}

export function createButton(initial: ButtonProps): ComponentHandle<ButtonProps> {
  let props: ButtonProps = { ...initial };
  const btn = document.createElement('button');
  btn.type = 'button';

  const render = (): void => {
    const variant = props.variant ?? 'secondary';
    btn.className = `tx-btn tx-btn--${variant}`;
    btn.disabled = Boolean(props.disabled || props.loading);
    if (props.ariaLabel) btn.setAttribute('aria-label', props.ariaLabel);
    else if (!props.label) btn.setAttribute('aria-label', props.icon ?? 'Action');
    btn.innerHTML = '';
    if (props.loading) {
      const spin = document.createElement('span');
      spin.className = 'tx-caption';
      spin.textContent = '⋯';
      btn.appendChild(spin);
    } else if (props.icon) {
      btn.appendChild(createIconElement(props.icon, 14));
    }
    if (props.label) {
      const span = document.createElement('span');
      span.textContent = props.label;
      btn.appendChild(span);
    }
  };

  btn.addEventListener('click', (ev) => {
    if (!btn.disabled) props.onClick?.(ev);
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

export interface IconButtonProps {
  icon: IconName;
  ariaLabel: string;
  title?: string;
  disabled?: boolean;
  onClick?: (ev: MouseEvent) => void;
}

export function createIconButton(initial: IconButtonProps): ComponentHandle<IconButtonProps> {
  let props = { ...initial };
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tx-icon-btn';

  const render = (): void => {
    btn.setAttribute('aria-label', props.ariaLabel);
    btn.title = props.title ?? props.ariaLabel;
    btn.disabled = Boolean(props.disabled);
    btn.innerHTML = '';
    btn.appendChild(createIconElement(props.icon, 16));
  };

  btn.addEventListener('click', (ev) => {
    if (!btn.disabled) props.onClick?.(ev);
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

export interface SegmentedOption<V extends string = string> {
  value: V;
  label: string;
}

export interface SegmentedProps<V extends string = string> {
  options: readonly SegmentedOption<V>[];
  value: V;
  accent?: boolean;
  ariaLabel?: string;
  onChange?: (val: V) => void;
}

export function createSegmented<V extends string = string>(
  initial: SegmentedProps<V>,
): ComponentHandle<SegmentedProps<V>> {
  let props = { ...initial };
  const el = document.createElement('div');
  el.className = 'tx-segmented';
  el.setAttribute('role', 'tablist');

  const render = (): void => {
    el.classList.toggle('tx-segmented--accent', Boolean(props.accent));
    if (props.ariaLabel) el.setAttribute('aria-label', props.ariaLabel);
    el.innerHTML = '';
    for (const opt of props.options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tx-segmented__btn';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(opt.value === props.value));
      b.textContent = opt.label;
      b.addEventListener('click', () => {
        if (opt.value !== props.value) {
          props = { ...props, value: opt.value };
          render();
          props.onChange?.(opt.value);
        }
      });
      el.appendChild(b);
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

export interface ToggleProps {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
}

export function createToggle(initial: ToggleProps): ComponentHandle<ToggleProps> {
  let props = { ...initial };
  const el = document.createElement('label');
  el.className = 'tx-toggle';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tx-toggle__track';
  btn.setAttribute('role', 'switch');
  const thumb = document.createElement('span');
  thumb.className = 'tx-toggle__thumb';
  btn.appendChild(thumb);

  const text = document.createElement('span');
  el.appendChild(btn);
  el.appendChild(text);

  const render = (): void => {
    btn.setAttribute('aria-checked', String(props.checked));
    btn.dataset['checked'] = String(props.checked);
    btn.disabled = Boolean(props.disabled);
    text.textContent = props.label;
  };

  btn.addEventListener('click', () => {
    if (props.disabled) return;
    props = { ...props, checked: !props.checked };
    render();
    props.onChange?.(props.checked);
  });

  render();
  return {
    el,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}

export interface SliderProps {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  unit?: string;
  commitOnChange?: boolean;
  onChange?: (val: number) => void;
}

export function createSlider(initial: SliderProps): ComponentHandle<SliderProps> {
  let props = { ...initial };
  const el = document.createElement('div');
  el.className = 'tx-slider';

  const labelEl = document.createElement('span');
  labelEl.className = 'tx-slider__label';

  const range = document.createElement('input');
  range.type = 'range';
  range.className = 'tx-slider__range';

  const valEl = document.createElement('span');
  valEl.className = 'tx-hot-number';

  el.append(labelEl, range, valEl);

  const render = (): void => {
    labelEl.textContent = props.label;
    range.min = String(props.min);
    range.max = String(props.max);
    range.step = String(props.step ?? 1);
    range.value = String(props.value);
    range.setAttribute('aria-label', props.label);
    valEl.textContent = `${props.value}${props.unit ?? ''}`;
  };

  const shouldCommitOnChange = (): boolean => props.commitOnChange ?? true;

  range.addEventListener('input', () => {
    const v = Number(range.value);
    props = { ...props, value: v };
    valEl.textContent = `${v}${props.unit ?? ''}`;
    if (!shouldCommitOnChange()) {
      props.onChange?.(v);
    }
  });

  range.addEventListener('change', () => {
    const v = Number(range.value);
    props = { ...props, value: v };
    valEl.textContent = `${v}${props.unit ?? ''}`;
    if (shouldCommitOnChange()) {
      props.onChange?.(v);
    }
  });

  // Premiere-style hot text scrub on label / readout drag
  const startScrub = (ev: MouseEvent): void => {
    const startX = ev.clientX;
    const startVal = props.value;
    let lastVal = startVal;
    const step = props.step ?? 1;
    const onMove = (m: MouseEvent): void => {
      const mult = m.shiftKey ? 10 : m.ctrlKey || m.metaKey ? 0.1 : 1;
      const delta = Math.round((m.clientX - startX) / 4) * step * mult;
      const clamped = Math.min(props.max, Math.max(props.min, Number((startVal + delta).toFixed(4))));
      if (clamped === lastVal) return;
      lastVal = clamped;
      props = { ...props, value: clamped };
      render();
      if (!shouldCommitOnChange()) {
        props.onChange?.(clamped);
      }
    };
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (shouldCommitOnChange() && lastVal !== startVal) {
        props.onChange?.(lastVal);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  labelEl.addEventListener('mousedown', startScrub);
  valEl.addEventListener('mousedown', startScrub);

  render();
  return {
    el,
    update(next) {
      props = { ...props, ...next };
      render();
    },
  };
}

export function createKbd(text: string): HTMLElement {
  const el = document.createElement('kbd');
  el.className = 'tx-kbd';
  el.textContent = text;
  return el;
}

export function createBadge(text: string, tone: 'neutral' | 'accent' | 'warn' | 'error' | 'success' = 'neutral'): HTMLElement {
  const el = document.createElement('span');
  el.className = tone === 'neutral' ? 'tx-badge' : `tx-badge tx-badge--${tone}`;
  el.textContent = text;
  return el;
}
