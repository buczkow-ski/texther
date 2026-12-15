// spec: ARCHITECTURE §5, FEATURES §14 (Zoom tab registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createZoomController } from './controller';
import { renderZoomView } from './view';

export const zoomTabHost: SplitTabHost = {
  tabId: 'zoom',
  titleKey: 'tab.zoom',
  icon: 'zoom-box',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createZoomController(ctx);
    const draw = (): void => renderZoomView(el, ctrl, i18n);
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

export const zoomModule: ToolModule = {
  id: 'zoom',
  tabId: 'zoom',
  titleKey: 'zoom.title',
  icon: 'zoom-box',
  group: 'animator',
  requires: {},
  mount: zoomTabHost.mount,
};
