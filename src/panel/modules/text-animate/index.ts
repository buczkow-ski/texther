// spec: ARCHITECTURE §5, FEATURES §1, §3, §4 (Text Animate tab module registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createTextAnimateController } from './controller';
import { renderTextAnimateView } from './view';

export const textAnimateTabHost: SplitTabHost = {
  tabId: 'text-animate',
  titleKey: 'tab.text-animate',
  icon: 'captions',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createTextAnimateController(ctx);
    const draw = (): void => renderTextAnimateView(el, ctrl, i18n);
    const unsub = ctrl.subscribe(draw);
    draw();
    void ctrl.refreshTranscriptStatus().catch(() => {});
    void ctrl.loadSystemFonts().catch(() => {});
    return {
      onVisible() {
        void ctrl.refreshTranscriptStatus().catch(() => {});
      },
      onSequenceChanged() {
        void ctrl.refreshTranscriptStatus().catch(() => {});
      },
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

export const textAnimateModules: ToolModule[] = [
  {
    id: 'reels-captions',
    tabId: 'text-animate',
    titleKey: 'reels.title',
    icon: 'captions',
    group: 'text',
    requires: { helper: true },
    mount: textAnimateTabHost.mount,
  },
  {
    id: 'animated-captions',
    tabId: 'text-animate',
    titleKey: 'animated.title',
    icon: 'captions',
    group: 'text',
    requires: {},
    mount: textAnimateTabHost.mount,
  },
  {
    id: 'manual-animations',
    tabId: 'text-animate',
    titleKey: 'manual.title',
    icon: 'sparkle',
    group: 'text',
    requires: {},
    mount: textAnimateTabHost.mount,
  },
];
