// spec: FEATURES §P.2, UI_DESIGN §4 (Split View 2x2 host, drop zones, resizable gutters, tab instance cache)
import {
  canDrop,
  clampRatio,
  closePane,
  dropTab,
  paneRects,
  type DropZone,
  type PaneId,
  type SplitLayoutState,
} from '../../core/layout/split';
import { type TabId } from '../../core/model/ids';
import { createIconButton } from '../components/controls';
import { createIconElement, type IconName } from '../icons/icons';
import { type I18n } from '../i18n/index';
import { type ToolContext, type ToolInstance } from '../modules/types';

export interface SplitTabHost {
  tabId: TabId;
  titleKey: string;
  icon: IconName;
  mount(el: HTMLElement, ctx: ToolContext): ToolInstance;
}

export interface SplitViewHandle {
  el: HTMLElement;
  update(layout: SplitLayoutState, i18n: I18n): void;
  setDraggingTab(tab: TabId | null): void;
  notifyLocaleChanged(i18n: I18n): void;
  destroy(): void;
}

const ZONES: readonly DropZone[] = ['left', 'right', 'top', 'bottom', 'center'];

function zoneRectStyle(zone: DropZone): Partial<CSSStyleDeclaration> {
  switch (zone) {
    case 'left':
      return { left: '0%', top: '0%', width: '25%', height: '100%' };
    case 'right':
      return { left: '75%', top: '0%', width: '25%', height: '100%' };
    case 'top':
      return { left: '25%', top: '0%', width: '50%', height: '25%' };
    case 'bottom':
      return { left: '25%', top: '75%', width: '50%', height: '25%' };
    case 'center':
      return { left: '25%', top: '25%', width: '50%', height: '50%' };
  }
}

interface GutterSpec {
  axis: 'col' | 'row';
  ratioKey: keyof SplitLayoutState['ratios'];
  style: Partial<CSSStyleDeclaration>;
}

function computeGutterSpecs(
  kind: SplitLayoutState['kind'],
  ratios: SplitLayoutState['ratios'],
): GutterSpec[] {
  const specs: GutterSpec[] = [];
  if (kind === 'cols-2' || kind === 'cols-2-left-split' || kind === 'cols-2-right-split' || kind === 'grid-4') {
    specs.push({
      axis: 'col',
      ratioKey: 'col',
      style: { left: `calc(${ratios.col * 100}% - 2px)`, top: '0%', width: '4px', height: '100%' },
    });
  }
  if (kind === 'rows-2' || kind === 'rows-2-bottom-split' || kind === 'rows-2-top-split' || kind === 'grid-4') {
    specs.push({
      axis: 'row',
      ratioKey: 'row',
      style: { top: `calc(${ratios.row * 100}% - 2px)`, left: '0%', height: '4px', width: '100%' },
    });
  }
  if (kind === 'cols-2-right-split') {
    const rr = ratios.rowRight ?? ratios.row;
    specs.push({
      axis: 'row',
      ratioKey: 'rowRight',
      style: {
        top: `calc(${rr * 100}% - 2px)`,
        left: `${ratios.col * 100}%`,
        height: '4px',
        width: `${(1 - ratios.col) * 100}%`,
      },
    });
  }
  if (kind === 'cols-2-left-split') {
    const rl = ratios.rowLeft ?? ratios.row;
    specs.push({
      axis: 'row',
      ratioKey: 'rowLeft',
      style: { top: `calc(${rl * 100}% - 2px)`, left: '0%', height: '4px', width: `${ratios.col * 100}%` },
    });
  }
  if (kind === 'rows-2-bottom-split') {
    const cb = ratios.colBottom ?? ratios.col;
    specs.push({
      axis: 'col',
      ratioKey: 'colBottom',
      style: {
        left: `calc(${cb * 100}% - 2px)`,
        top: `${ratios.row * 100}%`,
        width: '4px',
        height: `${(1 - ratios.row) * 100}%`,
      },
    });
  }
  if (kind === 'rows-2-top-split') {
    const ct = ratios.colTop ?? ratios.col;
    specs.push({
      axis: 'col',
      ratioKey: 'colTop',
      style: { left: `calc(${ct * 100}% - 2px)`, top: '0%', width: '4px', height: `${ratios.row * 100}%` },
    });
  }
  return specs;
}

export function createSplitView(opts: {
  tabs: readonly SplitTabHost[];
  layout: SplitLayoutState;
  i18n: I18n;
  getContext: () => ToolContext;
  onLayoutChange: (next: SplitLayoutState) => void;
}): SplitViewHandle {
  let layout = opts.layout;
  let i18n = opts.i18n;
  let draggingTab: TabId | null = null;
  let structureKey = '';

  const tabMap = new Map<TabId, SplitTabHost>(opts.tabs.map((t) => [t.tabId, t]));
  const mounted = new Map<TabId, { hostEl: HTMLElement; instance: ToolInstance }>();
  const visibleTabs = new Set<TabId>();
  const paneNodes = new Map<
    PaneId,
    {
      section: HTMLElement;
      titleText?: HTMLElement;
      closeBtn?: ReturnType<typeof createIconButton>;
    }
  >();
  const gutterNodes: Array<{ el: HTMLElement; ratioKey: keyof SplitLayoutState['ratios'] }> = [];

  const el = document.createElement('main');
  el.className = 'tx-split-host';

  const getStructureKey = (l: SplitLayoutState): string =>
    `${l.kind}|${l.panes.map((p) => `${p.id}:${p.tab}`).join(',')}`;

  const ensureMounted = (tabId: TabId, wasVisible: boolean): HTMLElement => {
    const existing = mounted.get(tabId);
    if (existing) {
      if (!wasVisible) {
        existing.instance.onVisible?.();
      }
      return existing.hostEl;
    }
    const hostEl = document.createElement('div');
    hostEl.className = 'tx-pane__content';
    const def = tabMap.get(tabId);
    if (def) {
      const instance = def.mount(hostEl, opts.getContext());
      mounted.set(tabId, { hostEl, instance });
    } else {
      hostEl.textContent = tabId;
    }
    return hostEl;
  };

  const syncDropOverlays = (): void => {
    for (const pane of layout.panes) {
      const node = paneNodes.get(pane.id);
      if (!node) continue;
      node.section.querySelector('.tx-drop-overlay')?.remove();
      if (!draggingTab) continue;

      const overlay = document.createElement('div');
      overlay.className = 'tx-drop-overlay';
      overlay.style.pointerEvents = 'auto';
      for (const zone of ZONES) {
        const allowed = canDrop(layout, draggingTab, pane.id, zone);
        const zEl = document.createElement('div');
        zEl.className = `tx-drop-zone${allowed ? '' : ' tx-drop-zone--invalid'}`;
        zEl.dataset['zone'] = zone;
        Object.assign(zEl.style, zoneRectStyle(zone));
        if (allowed) {
          zEl.addEventListener('dragover', (ev) => {
            ev.preventDefault();
            zEl.classList.add('tx-drop-zone--active');
          });
          zEl.addEventListener('dragleave', () => zEl.classList.remove('tx-drop-zone--active'));
          zEl.addEventListener('drop', (ev) => {
            ev.preventDefault();
            const tab = (ev.dataTransfer?.getData('application/x-texther-tab') as TabId) || draggingTab;
            draggingTab = null;
            syncDropOverlays();
            if (tab) {
              opts.onLayoutChange(dropTab(layout, tab, pane.id as PaneId, zone));
            }
          });
        }
        overlay.appendChild(zEl);
      }
      node.section.appendChild(overlay);
    }
  };

  const patchInPlace = (nextLayout: SplitLayoutState): void => {
    const rects = paneRects(nextLayout, 100, 100, 0);
    for (const pane of nextLayout.panes) {
      const node = paneNodes.get(pane.id);
      const r = rects[pane.id];
      if (!node || !r) continue;
      const isFocused = nextLayout.focused === pane.id;
      node.section.dataset['focused'] = String(isFocused);
      node.section.setAttribute('aria-selected', String(isFocused));
      node.section.style.left = `${r.x}%`;
      node.section.style.top = `${r.y}%`;
      node.section.style.width = `${r.w}%`;
      node.section.style.height = `${r.h}%`;
      if (node.titleText) {
        const meta = tabMap.get(pane.tab);
        if (meta) node.titleText.textContent = i18n.t(meta.titleKey);
      }
      if (node.closeBtn) {
        node.closeBtn.update({ ariaLabel: i18n.t('common.close') });
      }
    }

    const specs = computeGutterSpecs(nextLayout.kind, nextLayout.ratios);
    specs.forEach((spec, idx) => {
      const gNode = gutterNodes[idx];
      if (gNode && gNode.ratioKey === spec.ratioKey) {
        Object.assign(gNode.el.style, spec.style);
      }
    });
  };

  const renderGutters = (): void => {
    gutterNodes.length = 0;
    const specs = computeGutterSpecs(layout.kind, layout.ratios);
    for (const spec of specs) {
      const g = document.createElement('div');
      g.className = `tx-gutter tx-gutter--${spec.axis}`;
      Object.assign(g.style, spec.style);
      g.addEventListener('dblclick', () => {
        const next: SplitLayoutState = {
          ...layout,
          ratios: { ...layout.ratios, [spec.ratioKey]: 0.5 },
        };
        layout = next;
        patchInPlace(next);
        opts.onLayoutChange(next);
      });
      g.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        g.classList.add('tx-gutter--dragging');
        const rect = el.getBoundingClientRect();
        let draftLayout = layout;
        let moved = false;
        const onMove = (m: MouseEvent): void => {
          const frac =
            spec.axis === 'col'
              ? (m.clientX - rect.left) / Math.max(1, rect.width)
              : (m.clientY - rect.top) / Math.max(1, rect.height);
          const nextRatio = clampRatio(frac);
          if (draftLayout.ratios[spec.ratioKey] === nextRatio) return;
          moved = true;
          draftLayout = {
            ...draftLayout,
            ratios: { ...draftLayout.ratios, [spec.ratioKey]: nextRatio },
          };
          layout = draftLayout;
          patchInPlace(draftLayout);
        };
        const onUp = (): void => {
          g.classList.remove('tx-gutter--dragging');
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          if (moved) {
            opts.onLayoutChange(draftLayout);
          }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
      gutterNodes.push({ el: g, ratioKey: spec.ratioKey });
      el.appendChild(g);
    }
  };

  const render = (): void => {
    const nextKey = getStructureKey(layout);
    if (nextKey === structureKey && paneNodes.size === layout.panes.length) {
      patchInPlace(layout);
      return;
    }

    structureKey = nextKey;
    const rects = paneRects(layout, 100, 100, 0);
    const nextVisible = new Set(layout.panes.map((p) => p.tab));
    for (const [tabId, entry] of mounted.entries()) {
      if (visibleTabs.has(tabId) && !nextVisible.has(tabId)) {
        entry.instance.onHidden?.();
        entry.hostEl.remove();
      }
    }

    el.innerHTML = '';
    paneNodes.clear();

    for (const pane of layout.panes) {
      const r = rects[pane.id];
      const paneEl = document.createElement('section');
      const isFocused = layout.focused === pane.id;
      paneEl.className = 'tx-pane';
      paneEl.dataset['paneId'] = pane.id;
      paneEl.dataset['tab'] = pane.tab;
      paneEl.dataset['focused'] = String(isFocused);
      paneEl.setAttribute('aria-selected', String(isFocused));
      paneEl.style.left = `${r.x}%`;
      paneEl.style.top = `${r.y}%`;
      paneEl.style.width = `${r.w}%`;
      paneEl.style.height = `${r.h}%`;

      paneEl.addEventListener('mousedown', () => {
        if (layout.focused !== pane.id) {
          const next: SplitLayoutState = { ...layout, focused: pane.id };
          layout = next;
          patchInPlace(next);
          opts.onLayoutChange(next);
        }
      });

      let titleText: HTMLElement | undefined;
      let closeBtn: ReturnType<typeof createIconButton> | undefined;

      if (layout.panes.length > 1) {
        const header = document.createElement('div');
        header.className = 'tx-pane__header';
        header.draggable = true;
        header.addEventListener('dragstart', (ev) => {
          draggingTab = pane.tab;
          ev.dataTransfer?.setData('application/x-texther-tab', pane.tab);
          syncDropOverlays();
        });
        header.addEventListener('dragend', () => {
          draggingTab = null;
          syncDropOverlays();
        });

        const meta = tabMap.get(pane.tab);
        const titleWrap = document.createElement('span');
        titleWrap.className = 'tx-pane__title';
        if (meta) {
          titleWrap.appendChild(createIconElement(meta.icon, 13));
          titleText = document.createElement('span');
          titleText.textContent = i18n.t(meta.titleKey);
          titleWrap.appendChild(titleText);
        }

        closeBtn = createIconButton({
          icon: 'x',
          ariaLabel: i18n.t('common.close'),
          onClick: () => opts.onLayoutChange(closePane(layout, pane.id)),
        });
        header.append(titleWrap, closeBtn.el);
        paneEl.appendChild(header);
      }

      const body = document.createElement('div');
      body.className = 'tx-pane__body';
      body.appendChild(ensureMounted(pane.tab, visibleTabs.has(pane.tab)));
      paneEl.appendChild(body);

      paneNodes.set(pane.id, {
        section: paneEl,
        ...(titleText ? { titleText } : {}),
        ...(closeBtn ? { closeBtn } : {}),
      });
      el.appendChild(paneEl);
    }

    visibleTabs.clear();
    for (const tab of nextVisible) visibleTabs.add(tab);

    renderGutters();
    if (draggingTab) {
      syncDropOverlays();
    }
  };

  render();

  return {
    el,
    update(nextLayout, nextI18n) {
      layout = nextLayout;
      i18n = nextI18n;
      render();
    },
    setDraggingTab(tab) {
      if (draggingTab === tab) return;
      draggingTab = tab;
      syncDropOverlays();
    },
    notifyLocaleChanged(nextI18n) {
      i18n = nextI18n;
      for (const entry of mounted.values()) {
        entry.instance.onLocaleChanged?.(nextI18n);
      }
      patchInPlace(layout);
    },
    destroy() {
      for (const entry of mounted.values()) {
        entry.instance.unmount();
      }
      mounted.clear();
      visibleTabs.clear();
      paneNodes.clear();
      gutterNodes.length = 0;
    },
  };
}
