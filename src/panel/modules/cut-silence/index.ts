// spec: ARCHITECTURE §5, FEATURES §8 (Cut Silence tab registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createCutSilenceController } from './controller';
import { renderCutSilenceView } from './view';

export const cutSilenceTabHost: SplitTabHost = {
  tabId: 'cut-silence',
  titleKey: 'tab.cut-silence',
  icon: 'scissors-silence',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createCutSilenceController(ctx);
    const draw = (): void => renderCutSilenceView(el, ctrl, i18n);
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

export const cutSilenceModule: ToolModule = {
  id: 'cut-silence',
  tabId: 'cut-silence',
  titleKey: 'silence.title',
  icon: 'scissors-silence',
  group: 'workflow',
  requires: { helper: true },
  mount: cutSilenceTabHost.mount,
};
