// spec: ARCHITECTURE §5, FEATURES §13 (Scanner tab registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createScannerController } from './controller';
import { renderScannerView } from './view';

export const scannerTabHost: SplitTabHost = {
  tabId: 'scanner',
  titleKey: 'tab.scanner',
  icon: 'scan',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createScannerController(ctx);
    const draw = (): void => renderScannerView(el, ctrl, i18n);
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

export const scannerModule: ToolModule = {
  id: 'scanner',
  tabId: 'scanner',
  titleKey: 'scanner.title',
  icon: 'scan',
  group: 'workflow',
  requires: {},
  mount: scannerTabHost.mount,
};
