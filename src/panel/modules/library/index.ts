// spec: ARCHITECTURE §5, FEATURES §5, §6 (Library tab registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createLibraryController } from './controller';
import { renderLibraryView } from './view';

export const libraryTabHost: SplitTabHost = {
  tabId: 'library',
  titleKey: 'tab.library',
  icon: 'library',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createLibraryController(ctx);
    const draw = (): void => renderLibraryView(el, ctrl, i18n);
    const unsub = ctrl.subscribe(draw);
    draw();
    return {
      unmount() {
        unsub();
        ctrl.stopPreview();
        el.innerHTML = '';
      },
      onHidden() {
        ctrl.stopPreview();
      },
      onVisible() {
        void ctrl.refresh().catch(() => {});
      },
      onSequenceChanged() {
        void ctrl.refresh().catch(() => {});
      },
      onLocaleChanged(next) {
        i18n = next;
        draw();
      },
    };
  },
};

export const libraryModules: ToolModule[] = [
  {
    id: 'animations-library',
    tabId: 'library',
    titleKey: 'library.animations',
    icon: 'library',
    group: 'workflow',
    requires: {},
    mount: libraryTabHost.mount,
  },
  {
    id: 'user-library',
    tabId: 'library',
    titleKey: 'library.user',
    icon: 'library',
    group: 'workflow',
    requires: {},
    mount: libraryTabHost.mount,
  },
];
