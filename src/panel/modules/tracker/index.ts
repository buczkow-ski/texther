// spec: ARCHITECTURE §5, FEATURES §13 (Tracker tab registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createTrackerController } from './controller';
import { renderTrackerView } from './view';

export const trackerTabHost: SplitTabHost = {
  tabId: 'tracker',
  titleKey: 'tab.tracker',
  icon: 'crosshair',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createTrackerController(ctx);
    const draw = (): void => renderTrackerView(el, ctrl, i18n);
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

export const trackerModule: ToolModule = {
  id: 'tracker',
  tabId: 'tracker',
  titleKey: 'tracker.title',
  icon: 'crosshair',
  group: 'animator',
  requires: { helper: true },
  mount: trackerTabHost.mount,
};
