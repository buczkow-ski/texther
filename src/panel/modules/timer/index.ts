// spec: ARCHITECTURE §5, FEATURES §11 (Timer tab registration with live bus subscription cleanup)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createTimerController } from './controller';
import { renderTimerView } from './view';

export const timerTabHost: SplitTabHost = {
  tabId: 'timer',
  titleKey: 'tab.timer',
  icon: 'timer',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createTimerController(ctx);
    const draw = (): void => renderTimerView(el, ctrl, i18n);
    const unsub = ctrl.subscribe(draw);
    draw();
    return {
      unmount() {
        unsub();
        ctrl.destroy();
        el.innerHTML = '';
      },
      onVisible() {
        void ctrl.load().catch(() => {});
      },
      onLocaleChanged(next) {
        i18n = next;
        draw();
      },
    };
  },
};

export const timerModule: ToolModule = {
  id: 'timer',
  tabId: 'timer',
  titleKey: 'timer.title',
  icon: 'timer',
  group: 'workflow',
  requires: { helper: true },
  mount: timerTabHost.mount,
};
