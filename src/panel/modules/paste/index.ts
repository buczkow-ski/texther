// spec: ARCHITECTURE §5, FEATURES §10 (Paste Image tab registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createPasteController } from './controller';
import { renderPasteView } from './view';

export const pasteTabHost: SplitTabHost = {
  tabId: 'paste',
  titleKey: 'tab.paste',
  icon: 'clipboard-image',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createPasteController(ctx);
    const draw = (): void => renderPasteView(el, ctrl, i18n);
    const unsub = ctrl.subscribe(draw);
    draw();
    return {
      unmount() {
        unsub();
        el.innerHTML = '';
      },
      onLocaleChanged(next) {
        i18n = next;
        draw();
      },
    };
  },
};

export const pasteModule: ToolModule = {
  id: 'paste-image',
  tabId: 'paste',
  titleKey: 'paste.title',
  icon: 'clipboard-image',
  group: 'workflow',
  requires: { helper: true },
  mount: pasteTabHost.mount,
};
