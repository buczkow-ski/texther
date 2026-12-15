// spec: ARCHITECTURE §5, FEATURES §7 (SearchBar tab registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createSearchTabController } from './controller';
import { renderSearchTabView } from './view';

export const searchTabHost: SplitTabHost = {
  tabId: 'search',
  titleKey: 'tab.search',
  icon: 'search',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createSearchTabController(ctx);
    const draw = (): void => renderSearchTabView(el, ctrl, i18n);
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

export const searchModule: ToolModule = {
  id: 'searchbar',
  tabId: 'search',
  titleKey: 'tab.search',
  icon: 'search',
  group: 'workflow',
  requires: { helper: true },
  mount: searchTabHost.mount,
};
