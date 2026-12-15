// spec: UI_DESIGN §3, FEATURES §P.2 (Top tab bar with brand mark, drag-to-reorder/split, SearchBar & Settings buttons)
import { type SplitLayoutState } from '../../core/layout/split';
import { type TabId } from '../../core/model/ids';
import { createIconButton } from '../components/controls';
import { createIconElement, type IconName } from '../icons/icons';
import { type I18n } from '../i18n/index';

export interface TabMeta {
  tabId: TabId;
  titleKey: string;
  icon: IconName;
}

export interface TabBarHandle {
  el: HTMLElement;
  update(layout: SplitLayoutState, i18n: I18n): void;
  syncScroll(): void;
  destroy(): void;
}

export function createTabBar(opts: {
  tabs: readonly TabMeta[];
  layout: SplitLayoutState;
  i18n: I18n;
  onSelectTab: (tab: TabId) => void;
  onReorderTab: (fromTab: TabId, toTab: TabId) => void;
  onStartDragTab: (tab: TabId) => void;
  onEndDragTab: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
}): TabBarHandle {
  let layout = opts.layout;
  let i18n = opts.i18n;
  const tabMetaMap = new Map<TabId, TabMeta>(opts.tabs.map((t) => [t.tabId, t]));

  const el = document.createElement('header');
  el.className = 'tx-tabbar';

  const brandBtn = document.createElement('button');
  brandBtn.type = 'button';
  brandBtn.className = 'tx-brand-btn';
  brandBtn.title = 'Texther';
  brandBtn.setAttribute('aria-label', 'Texther');
  brandBtn.appendChild(createIconElement('sparkle', 18));
  brandBtn.addEventListener('click', () => opts.onOpenSettings());

  const track = document.createElement('div');
  track.className = 'tx-tabbar__track';

  const leftBtn = document.createElement('button');
  leftBtn.type = 'button';
  leftBtn.className = 'tx-tabbar__scroll-btn tx-tabbar__scroll-btn--left';
  leftBtn.hidden = true;
  leftBtn.appendChild(createIconElement('chevron-left', 14));

  const scroller = document.createElement('nav');
  scroller.className = 'tx-tabbar__scroller';
  scroller.setAttribute('role', 'tablist');

  const rightBtn = document.createElement('button');
  rightBtn.type = 'button';
  rightBtn.className = 'tx-tabbar__scroll-btn tx-tabbar__scroll-btn--right';
  rightBtn.hidden = true;
  rightBtn.appendChild(createIconElement('chevron-right', 14));

  track.append(leftBtn, scroller, rightBtn);

  const searchBtn = createIconButton({
    icon: 'search',
    ariaLabel: i18n.t('tab.search'),
    onClick: () => opts.onOpenSearch(),
  });

  const settingsBtn = createIconButton({
    icon: 'gear',
    ariaLabel: i18n.t('common.settings'),
    onClick: () => opts.onOpenSettings(),
  });

  el.append(brandBtn, track, searchBtn.el, settingsBtn.el);

  const syncScroll = (): void => {
    const trackWidth = track.clientWidth;
    const contentWidth = scroller.scrollWidth;
    const viewWidth = scroller.clientWidth;
    const hideLeft = trackWidth > 0 && contentWidth <= trackWidth + 1 ? true : scroller.scrollLeft <= 1;
    const hideRight =
      trackWidth > 0 && contentWidth <= trackWidth + 1
        ? true
        : !(viewWidth > 0 && scroller.scrollLeft + viewWidth < contentWidth - 1);

    const active = document.activeElement;
    if (hideLeft && active === leftBtn) {
      if (!hideRight) rightBtn.focus();
      else scroller.focus?.();
    } else if (hideRight && active === rightBtn) {
      if (!hideLeft) leftBtn.focus();
      else scroller.focus?.();
    }

    leftBtn.hidden = hideLeft;
    rightBtn.hidden = hideRight;
  };

  const scrollByDir = (dir: -1 | 1): void => {
    const step = Math.max(120, Math.round((scroller.clientWidth || 240) * 0.65));
    const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const target = Math.max(0, Math.min(maxScroll, scroller.scrollLeft + dir * step));
    const reduceMotion = document.documentElement.dataset['reduceMotion'] === 'true';
    if (typeof scroller.scrollTo === 'function') {
      try {
        scroller.scrollTo({ left: target, behavior: reduceMotion ? 'auto' : 'smooth' });
      } catch {
        scroller.scrollLeft = target;
      }
    } else {
      scroller.scrollLeft = target;
    }
    syncScroll();
  };

  leftBtn.addEventListener('click', () => scrollByDir(-1));
  rightBtn.addEventListener('click', () => scrollByDir(1));
  scroller.addEventListener('scroll', syncScroll, { passive: true });
  scroller.addEventListener(
    'wheel',
    (ev) => {
      if (ev.deltaY !== 0 && ev.deltaX === 0 && scroller.scrollWidth > scroller.clientWidth + 1) {
        ev.preventDefault();
        const scale = ev.deltaMode === 1 ? 24 : ev.deltaMode === 2 ? scroller.clientWidth || 240 : 1;
        scroller.scrollLeft += ev.deltaY * scale;
        syncScroll();
      }
    },
    { passive: false },
  );

  let rafId: number | null = null;
  const scheduleSyncScroll = (): void => {
    if (typeof requestAnimationFrame === 'function') {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncScroll();
      });
    } else {
      syncScroll();
    }
  };

  const onWindowResize = (): void => scheduleSyncScroll();
  window.addEventListener('resize', onWindowResize);

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => scheduleSyncScroll());
    resizeObserver.observe(track);
  }

  let draggingTab: TabId | null = null;
  let lastFocusedTab: TabId | undefined;

  const render = (): void => {
    const visibleTabs = new Set(layout.panes.map((p) => p.tab));
    const focusedPane = layout.panes.find((p) => p.id === layout.focused) ?? layout.panes[0];
    const focusedTab = focusedPane?.tab;
    const focusedChanged = focusedTab !== lastFocusedTab;
    lastFocusedTab = focusedTab;
    const hidden = new Set(layout.hiddenTabs);
    const prevScrollLeft = scroller.scrollLeft;

    scroller.innerHTML = '';
    let focusedBtn: HTMLButtonElement | null = null;
    for (const tabId of layout.tabOrder) {
      if (hidden.has(tabId)) continue;
      const meta = tabMetaMap.get(tabId);
      if (!meta) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tx-tab';
      btn.draggable = true;
      btn.dataset['tab'] = tabId;
      btn.dataset['visible'] = String(visibleTabs.has(tabId));
      btn.dataset['focused'] = String(focusedTab === tabId);
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(focusedTab === tabId));
      if (focusedTab === tabId) focusedBtn = btn;

      btn.appendChild(createIconElement(meta.icon, 14));
      const lbl = document.createElement('span');
      lbl.className = 'tx-tab__label';
      lbl.textContent = i18n.t(meta.titleKey);
      btn.appendChild(lbl);

      btn.addEventListener('click', () => opts.onSelectTab(tabId));
      btn.addEventListener('dragstart', (ev) => {
        draggingTab = tabId;
        btn.dataset['dragging'] = 'true';
        ev.dataTransfer?.setData('application/x-texther-tab', tabId);
        opts.onStartDragTab(tabId);
      });
      btn.addEventListener('dragend', () => {
        draggingTab = null;
        delete btn.dataset['dragging'];
        opts.onEndDragTab();
      });
      btn.addEventListener('dragover', (ev) => {
        if (draggingTab && draggingTab !== tabId) {
          ev.preventDefault();
        }
      });
      btn.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const from = (ev.dataTransfer?.getData('application/x-texther-tab') as TabId) || draggingTab;
        if (from && from !== tabId) {
          opts.onReorderTab(from, tabId);
        }
      });

      scroller.appendChild(btn);
    }

    scroller.scrollLeft = prevScrollLeft;
    if (focusedChanged && focusedBtn && typeof focusedBtn.scrollIntoView === 'function') {
      focusedBtn.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }

    const leftLabel = i18n.t('shell.scrollTabsLeft');
    const rightLabel = i18n.t('shell.scrollTabsRight');
    leftBtn.setAttribute('aria-label', leftLabel);
    leftBtn.title = leftLabel;
    rightBtn.setAttribute('aria-label', rightLabel);
    rightBtn.title = rightLabel;

    searchBtn.update({ ariaLabel: i18n.t('tab.search') });
    settingsBtn.update({ ariaLabel: i18n.t('common.settings') });
    syncScroll();
    scheduleSyncScroll();
  };

  render();
  return {
    el,
    update(nextLayout, nextI18n) {
      layout = nextLayout;
      i18n = nextI18n;
      render();
    },
    syncScroll,
    destroy() {
      window.removeEventListener('resize', onWindowResize);
      resizeObserver?.disconnect();
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    },
  };
}
