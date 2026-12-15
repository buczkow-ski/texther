// spec: ARCHITECTURE §5, FEATURES §15-§18 (Animator tab module registration)
import { type AnimatorTab } from '../../../core/model/ids';
import { type I18n } from '../../i18n/index';
import { type SplitTabHost } from '../../shell/split-view';
import { type ToolContext, type ToolInstance, type ToolModule } from '../types';
import { createAnimatorController } from './controller';
import { renderAnimatorView } from './view';

export function mountAnimatorModule(
  el: HTMLElement,
  ctx: ToolContext,
  initialSubtab: AnimatorTab = 'ease',
): ToolInstance {
  let i18n: I18n = ctx.i18n;
  const ctrl = createAnimatorController(ctx, initialSubtab);
  const draw = (): void => renderAnimatorView(el, ctrl, i18n);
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
}

export const animatorTabHost: SplitTabHost = {
  tabId: 'animator',
  titleKey: 'tab.animator',
  icon: 'bezier',
  mount(el: HTMLElement, ctx: ToolContext) {
    return mountAnimatorModule(el, ctx, 'ease');
  },
};

export const animatorModules: ToolModule[] = [
  { id: 'ease-keyframes', tabId: 'animator', titleKey: 'animator.ease', icon: 'ease', group: 'animator', requires: {}, mount: animatorTabHost.mount },
  { id: 'speed-ramping', tabId: 'animator', titleKey: 'animator.ramp', icon: 'ramp', group: 'animator', requires: {}, mount: animatorTabHost.mount },
  { id: 'anchor-control', tabId: 'animator', titleKey: 'animator.anchor', icon: 'anchor', group: 'animator', requires: {}, mount: animatorTabHost.mount },
  { id: 'motion-to-transform', tabId: 'animator', titleKey: 'animator.transfer', icon: 'transform', group: 'animator', requires: {}, mount: animatorTabHost.mount },
];
