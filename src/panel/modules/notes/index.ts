// spec: ARCHITECTURE §5, FEATURES §12 (Notes tab registration with mount/visible/sequence load)
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolModule } from '../types';
import { createNotesController } from './controller';
import { renderNotesView } from './view';

export const notesTabHost: SplitTabHost = {
  tabId: 'notes',
  titleKey: 'tab.notes',
  icon: 'notebook',
  mount(el: HTMLElement, ctx: ToolContext) {
    let i18n: I18n = ctx.i18n;
    const ctrl = createNotesController(ctx);
    const draw = (): void => renderNotesView(el, ctrl, i18n);
    const unsub = ctrl.subscribe(draw);
    draw();
    void ctrl.load().catch(() => {});
    return {
      unmount() {
        unsub();
        el.innerHTML = '';
      },
      onVisible() {
        void ctrl.load().catch(() => {});
      },
      onSequenceChanged(seq) {
        void ctrl.load(seq?.sequenceId ?? null).catch(() => {});
      },
      onLocaleChanged(next) {
        i18n = next;
        draw();
      },
    };
  },
};

export const notesModule: ToolModule = {
  id: 'notes',
  tabId: 'notes',
  titleKey: 'notes.title',
  icon: 'notebook',
  group: 'workflow',
  requires: {},
  mount: notesTabHost.mount,
};
