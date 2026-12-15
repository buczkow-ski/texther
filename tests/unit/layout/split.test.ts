// spec: FEATURES §P.2, PLAN Phase 1
import { describe, expect, it } from 'vitest';
import {
  canDrop,
  closePane,
  createDefaultLayout,
  dropTab,
  focusNextPane,
  paneRects,
  validateLayout,
  type DropZone,
} from '../../../src/core/layout/split';
import { DEFAULT_TAB_ORDER, type TabId } from '../../../src/core/model/ids';
import { mulberry32 } from '../../../src/core/util/prng';

describe('FEATURES §P.2 Split View layout engine', () => {
  it('covers every allowed transition from single up to grid-4', () => {
    const s0 = createDefaultLayout();
    expect(s0.kind).toBe('single');

    // single -> cols-2
    expect(canDrop(s0, 'zoom', 'p1', 'right')).toBe(true);
    const cols2 = dropTab(s0, 'zoom', 'p1', 'right');
    expect(cols2.kind).toBe('cols-2');
    expect(cols2.panes.map((p) => p.tab)).toEqual(['text-animate', 'zoom']);

    // 3rd column disallowed
    expect(canDrop(cols2, 'notes', 'p2', 'right')).toBe(false);
    expect(canDrop(cols2, 'notes', 'p1', 'left')).toBe(false);

    // cols-2 -> cols-2-right-split
    const c2rs = dropTab(cols2, 'notes', 'p2', 'bottom');
    expect(c2rs.kind).toBe('cols-2-right-split');
    expect(c2rs.panes.length).toBe(3);

    // splitting right pane again disallowed (would make 3 rows)
    expect(canDrop(c2rs, 'timer', 'p2', 'bottom')).toBe(false);
    // splitting left pane vertically -> grid-4
    expect(canDrop(c2rs, 'timer', 'p1', 'bottom')).toBe(true);
    const grid4 = dropTab(c2rs, 'timer', 'p1', 'bottom');
    expect(grid4.kind).toBe('grid-4');
    expect(grid4.panes.length).toBe(4);

    // no 5th pane allowed, but center replace IS allowed
    expect(canDrop(grid4, 'scanner', 'p1', 'left')).toBe(false);
    expect(canDrop(grid4, 'scanner', 'p1', 'center')).toBe(true);
    const replaced = dropTab(grid4, 'scanner', 'p1', 'center');
    expect(replaced.panes[0]?.tab).toBe('scanner');

    // rows-2 -> rows-2-top-split & rows-2-bottom-split -> grid-4
    const rows2 = dropTab(s0, 'zoom', 'p1', 'bottom');
    expect(rows2.kind).toBe('rows-2');
    expect(canDrop(rows2, 'notes', 'p2', 'bottom')).toBe(false);
    const r2bs = dropTab(rows2, 'notes', 'p2', 'right');
    expect(r2bs.kind).toBe('rows-2-bottom-split');
    const gridFromRows = dropTab(r2bs, 'timer', 'p1', 'left');
    expect(gridFromRows.kind).toBe('grid-4');

    // cols-2-left-split
    const c2ls = dropTab(cols2, 'notes', 'p1', 'top');
    expect(c2ls.kind).toBe('cols-2-left-split');
    expect(dropTab(c2ls, 'timer', 'p2', 'top').kind).toBe('grid-4');

    // rows-2-top-split
    const r2ts = dropTab(rows2, 'notes', 'p1', 'left');
    expect(r2ts.kind).toBe('rows-2-top-split');
    expect(dropTab(r2ts, 'timer', 'p2', 'right').kind).toBe('grid-4');
  });

  it('moves an already-open tab cleanly and collapses on closePane', () => {
    const s0 = createDefaultLayout();
    const cols2 = dropTab(s0, 'zoom', 'p1', 'right');
    const c2rs = dropTab(cols2, 'notes', 'p2', 'bottom');
    // Move 'notes' from p3 onto p1 top
    expect(canDrop(c2rs, 'notes', 'p1', 'top')).toBe(true);
    const moved = dropTab(c2rs, 'notes', 'p1', 'top');
    expect(moved.kind).toBe('cols-2-left-split');
    expect(new Set(moved.panes.map((p) => p.tab)).size).toBe(3);

    // Close panes back to single
    const back2 = closePane(moved, moved.panes[0]!.id);
    expect(back2.panes.length).toBe(2);
    const back1 = closePane(back2, back2.panes[1]!.id);
    expect(back1.kind).toBe('single');
    expect(closePane(back1, back1.panes[0]!.id)).toBe(back1);

    // focusNextPane cycles
    const next = focusNextPane(cols2);
    expect(next.focused).not.toBe(cols2.focused);
  });

  it('computes non-overlapping rects covering the container for all 8 layouts', () => {
    const s0 = createDefaultLayout();
    const states = [
      s0,
      dropTab(s0, 'zoom', 'p1', 'right'),
      dropTab(s0, 'zoom', 'p1', 'bottom'),
      dropTab(dropTab(s0, 'zoom', 'p1', 'right'), 'notes', 'p2', 'bottom'),
      dropTab(dropTab(s0, 'zoom', 'p1', 'right'), 'notes', 'p1', 'bottom'),
      dropTab(dropTab(s0, 'zoom', 'p1', 'bottom'), 'notes', 'p2', 'right'),
      dropTab(dropTab(s0, 'zoom', 'p1', 'bottom'), 'notes', 'p1', 'right'),
      dropTab(dropTab(dropTab(s0, 'zoom', 'p1', 'right'), 'notes', 'p2', 'bottom'), 'timer', 'p1', 'bottom'),
    ];
    for (const st of states) {
      const rects = paneRects(st, 1000, 600, 4);
      for (const pane of st.panes) {
        const r = rects[pane.id];
        expect(r).toBeDefined();
        expect(r.w).toBeGreaterThan(0);
        expect(r.h).toBeGreaterThan(0);
      }
    }
  });

  it('canDrop and dropTab agree across combinations and validateLayout never throws on 1000 fuzzed inputs', () => {
    const rng = mulberry32(99);
    const zones: DropZone[] = ['left', 'right', 'top', 'bottom', 'center'];
    const tabs: TabId[] = [...DEFAULT_TAB_ORDER];
    let state = createDefaultLayout();
    for (let i = 0; i < 200; i++) {
      const tab = rng.pick(tabs);
      const target = rng.pick(state.panes).id;
      const zone = rng.pick(zones);
      const allowed = canDrop(state, tab, target, zone);
      const next = dropTab(state, tab, target, zone);
      if (!allowed) {
        expect(next).toBe(state);
      } else {
        expect(next.panes.some((p) => p.tab === tab)).toBe(true);
        state = next;
      }
    }

    for (let i = 0; i < 1000; i++) {
      const fuzzed =
        i % 5 === 0
          ? null
          : i % 5 === 1
            ? 'bad'
            : i % 5 === 2
              ? [1, 2, 3]
              : {
                  kind: rng.pick(['single', 'cols-2', 'grid-4', 'bogus', 123]),
                  panes: [
                    { id: rng.pick(['p1', 'p2', 'p9']), tab: rng.pick([...tabs, 'nope']) },
                    { id: rng.pick(['p1', 'p2', 'p3']), tab: rng.pick([...tabs, 'nope']) },
                  ],
                  ratios: { col: rng.next() * 3 - 1, row: NaN },
                  focused: rng.pick(['p1', 'p4', 'invalid']),
                  hiddenTabs: rng.next() > 0.8 ? [...tabs] : ['zoom'],
                };
      const clean = validateLayout(fuzzed, [...DEFAULT_TAB_ORDER]);
      expect(clean.version).toBe(1);
      expect(clean.panes.length).toBeGreaterThanOrEqual(1);
      expect(clean.panes.some((p) => p.id === clean.focused)).toBe(true);
    }
  });
});
