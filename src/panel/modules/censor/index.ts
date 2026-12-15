// spec: ARCHITECTURE §5, FEATURES §9 (Auto Censor tab registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createCensorController } from './controller';
import { renderCensorView } from './view';

export const censorTabHost: SplitTabHost = {
  tabId: 'censor',
  titleKey: 'tab.censor',
  icon: 'bleep',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createCensorController(ctx);
    const draw = (): void => renderCensorView(el, ctrl, i18n);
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

export const censorModule: ToolModule = {
  id: 'auto-censor',
  tabId: 'censor',
  titleKey: 'censor.title',
  icon: 'bleep',
  group: 'workflow',
  requires: { helper: true },
  mount: censorTabHost.mount,
};
