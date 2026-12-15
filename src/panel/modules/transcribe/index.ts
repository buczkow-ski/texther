// spec: ARCHITECTURE §5, FEATURES §2 (Transcribe tab module registration)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createTranscribeController } from './controller';
import { cleanupTranscribeView, renderTranscribeView } from './view';

export const transcribeTabHost: SplitTabHost = {
  tabId: 'transcribe',
  titleKey: 'tab.transcribe',
  icon: 'waveform-text',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createTranscribeController(ctx);
    const draw = (): void => renderTranscribeView(el, ctrl, i18n);
    const unsub = ctrl.subscribe(draw);
    draw();
    return {
      unmount() {
        unsub();
        cleanupTranscribeView(el);
        ctrl.destroy();
        el.innerHTML = '';
      },
      onLocaleChanged(next) {
        i18n = next;
        draw();
      },
    };
  },
};

export const transcribeModule: ToolModule = {
  id: 'transcribe',
  tabId: 'transcribe',
  titleKey: 'transcribe.title',
  icon: 'waveform-text',
  group: 'text',
  requires: { helper: true },
  mount: transcribeTabHost.mount,
};
