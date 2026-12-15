// spec: FEATURES §P.5, UI_DESIGN §6 (Toast notification queue: max 3 visible, copy error detail)
import { type EventBus, type ToastSpec } from '../../bridge/bus-events';
import { createButton } from '../components/controls';
import { type I18n } from '../i18n/index';
import { type ToastController } from '../modules/types';

export interface ToastHostHandle {
  el: HTMLElement;
  controller: ToastController;
  setDefaultDuration(ms: number): void;
  setI18n(i18n: I18n): void;
  destroy(): void;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback (CEP Chromium may deny clipboard permissions)
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function createToastHost(bus: EventBus, defaultDurationMs = 4000, initialI18n?: I18n): ToastHostHandle {
  let durationMs = defaultDurationMs;
  let i18n: I18n | undefined = initialI18n;
  const el = document.createElement('div');
  el.className = 'tx-toasts';
  el.setAttribute('aria-live', 'polite');

  const show = (spec: ToastSpec): void => {
    while (el.children.length >= 3) {
      el.firstElementChild?.remove();
    }
    const card = document.createElement('div');
    card.className = `tx-toast tx-toast--${spec.kind}`;
    card.setAttribute('role', spec.kind === 'error' ? 'alert' : 'status');

    const titleEl = document.createElement('div');
    titleEl.className = 'tx-toast__title';
    titleEl.textContent = spec.title;
    card.appendChild(titleEl);

    if (spec.body) {
      const bodyEl = document.createElement('div');
      bodyEl.className = 'tx-toast__body';
      bodyEl.textContent = spec.body;
      card.appendChild(bodyEl);
    }

    const actionsRow = document.createElement('div');
    actionsRow.className = 'tx-row';
    actionsRow.style.marginTop = 'var(--tx-space-3)';

    if (spec.actions) {
      for (const act of spec.actions) {
        const b = createButton({
          label: act.label,
          variant: 'ghost',
          onClick: () => {
            act.run?.();
            if (act.commandId) {
              bus.emit('com.texther.command.run', { commandId: act.commandId, source: 'ui' });
            }
            card.remove();
          },
        });
        actionsRow.appendChild(b.el);
      }
    }

    if (spec.detail) {
      const copyBtn = createButton({
        label: i18n ? i18n.t('common.copyDetail') : 'Copy detail',
        variant: 'ghost',
        onClick: () => {
          void copyTextToClipboard(spec.detail ?? '').catch(() => {});
        },
      });
      actionsRow.appendChild(copyBtn.el);
    }

    if (actionsRow.children.length > 0) {
      card.appendChild(actionsRow);
    }

    const ms = spec.durationMs ?? (spec.kind === 'error' ? Math.max(durationMs, 8000) : durationMs);
    let timer = window.setTimeout(() => card.remove(), ms);
    card.addEventListener('mouseenter', () => window.clearTimeout(timer));
    card.addEventListener('mouseleave', () => {
      timer = window.setTimeout(() => card.remove(), ms);
    });
    el.appendChild(card);
  };

  const unsub = bus.on('com.texther.toast', (spec) => show(spec));

  const controller: ToastController = {
    show(spec) {
      bus.emit('com.texther.toast', spec);
    },
    info(title, body) {
      bus.emit('com.texther.toast', { kind: 'info', title, ...(body ? { body } : {}) });
    },
    success(title, body) {
      bus.emit('com.texther.toast', { kind: 'success', title, ...(body ? { body } : {}) });
    },
    warning(title, body) {
      bus.emit('com.texther.toast', { kind: 'warning', title, ...(body ? { body } : {}) });
    },
    error(title, body, detail) {
      bus.emit('com.texther.toast', {
        kind: 'error',
        title,
        ...(body ? { body } : {}),
        ...(detail ? { detail } : {}),
      });
    },
  };

  return {
    el,
    controller,
    setDefaultDuration(ms) {
      durationMs = ms;
    },
    setI18n(next) {
      i18n = next;
    },
    destroy() {
      unsub();
    },
  };
}
