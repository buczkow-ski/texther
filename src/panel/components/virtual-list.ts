// spec: UI_DESIGN §6, PLAN Phase 7 (@tanstack/virtual-core virtualised list and grid keeping DOM bounded)
import { elementScroll, observeElementOffset, observeElementRect, Virtualizer } from '@tanstack/virtual-core';

export interface VirtualListProps<T> {
  items: readonly T[];
  rowHeight: number;
  height?: number;
  renderRow: (item: T, index: number) => HTMLElement;
}

export function createVirtualList<T>(initial: VirtualListProps<T>): {
  el: HTMLElement;
  update(items: readonly T[]): void;
  destroy(): void;
} {
  let items = initial.items;
  const scroller = document.createElement('div');
  scroller.className = 'tx-scroll';
  scroller.style.position = 'relative';
  scroller.style.height = `${initial.height ?? 320}px`;
  scroller.setAttribute('role', 'listbox');

  const inner = document.createElement('div');
  inner.style.position = 'relative';
  inner.style.width = '100%';
  scroller.appendChild(inner);

  const virtualizer = new Virtualizer<HTMLElement, HTMLElement>({
    count: items.length,
    getScrollElement: () => scroller,
    estimateSize: () => initial.rowHeight,
    overscan: 4,
    observeElementRect,
    observeElementOffset,
    scrollToFn: elementScroll,
    onChange: () => paint(),
  });

  const paint = (): void => {
    inner.style.height = `${virtualizer.getTotalSize()}px`;
    inner.innerHTML = '';
    const vItems = virtualizer.getVirtualItems();
    // Fallback when running in happy-dom where scrollElement clientHeight may be 0
    const indices =
      vItems.length > 0
        ? vItems.map((vi) => ({ index: vi.index, start: vi.start, size: vi.size }))
        : Array.from({ length: Math.min(items.length, 24) }, (_, idx) => ({
            index: idx,
            start: idx * initial.rowHeight,
            size: initial.rowHeight,
          }));

    for (const vi of indices) {
      const item = items[vi.index];
      if (item === undefined) continue;
      const row = initial.renderRow(item, vi.index);
      row.style.position = 'absolute';
      row.style.top = '0';
      row.style.left = '0';
      row.style.width = '100%';
      row.style.transform = `translateY(${vi.start}px)`;
      inner.appendChild(row);
    }
  };

  const cleanup = virtualizer._didMount();
  virtualizer._willUpdate();
  paint();

  return {
    el: scroller,
    update(nextItems) {
      items = nextItems;
      virtualizer.setOptions({ ...virtualizer.options, count: items.length });
      virtualizer._willUpdate();
      paint();
    },
    destroy() {
      cleanup();
    },
  };
}

export interface VirtualGridProps<T> {
  items: readonly T[];
  columns: number;
  tileHeight: number;
  height?: number;
  renderTile: (item: T, index: number) => HTMLElement;
}

export function createVirtualGrid<T>(initial: VirtualGridProps<T>): {
  el: HTMLElement;
  update(items: readonly T[], columns?: number): void;
  destroy(): void;
} {
  let items = initial.items;
  let columns = Math.max(1, initial.columns);

  const rowCount = (): number => Math.ceil(items.length / columns);
  const rowsAsArrays = (): T[][] => {
    const rows: T[][] = [];
    for (let i = 0; i < items.length; i += columns) {
      rows.push(items.slice(i, i + columns) as T[]);
    }
    return rows;
  };

  const list = createVirtualList<T[]>({
    items: rowsAsArrays(),
    rowHeight: initial.tileHeight,
    ...(initial.height !== undefined ? { height: initial.height } : {}),
    renderRow: (rowItems, rowIdx) => {
      const rowEl = document.createElement('div');
      rowEl.style.display = 'grid';
      rowEl.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      rowEl.style.gap = '8px';
      rowEl.style.paddingBottom = '8px';
      rowItems.forEach((item, colIdx) => {
        rowEl.appendChild(initial.renderTile(item, rowIdx * columns + colIdx));
      });
      return rowEl;
    },
  });

  return {
    el: list.el,
    update(nextItems, nextCols) {
      items = nextItems;
      if (nextCols !== undefined) columns = Math.max(1, nextCols);
      if (rowCount() >= 0) {
        list.update(rowsAsArrays());
      }
    },
    destroy: () => list.destroy(),
  };
}
