// spec: FEATURES §P.2 (Split View up to 2x2), PLAN Phase 1
import { DEFAULT_TAB_ORDER, type TabId } from '../model/ids';

export type PaneId = 'p1' | 'p2' | 'p3' | 'p4';

export type SplitLayoutKind =
  | 'single'
  | 'cols-2'
  | 'rows-2'
  | 'cols-2-right-split'
  | 'cols-2-left-split'
  | 'rows-2-bottom-split'
  | 'rows-2-top-split'
  | 'grid-4';

export interface SplitRatios {
  col: number;
  row: number;
  colTop?: number;
  colBottom?: number;
  rowLeft?: number;
  rowRight?: number;
}

export interface SplitLayoutState {
  version: 1;
  kind: SplitLayoutKind;
  panes: { id: PaneId; tab: TabId }[];
  ratios: SplitRatios;
  focused: PaneId;
  tabOrder: TabId[];
  hiddenTabs: TabId[];
}

export type DropZone = 'left' | 'right' | 'top' | 'bottom' | 'center';

export interface PaneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PANE_IDS: readonly PaneId[] = ['p1', 'p2', 'p3', 'p4'];
const VALID_KINDS = new Set<SplitLayoutKind>([
  'single',
  'cols-2',
  'rows-2',
  'cols-2-right-split',
  'cols-2-left-split',
  'rows-2-bottom-split',
  'rows-2-top-split',
  'grid-4',
]);

export function clampRatio(r: number): number {
  if (!Number.isFinite(r)) return 0.5;
  return Math.min(0.8, Math.max(0.2, r));
}

export function createDefaultLayout(knownTabs: readonly TabId[] = DEFAULT_TAB_ORDER): SplitLayoutState {
  const order = knownTabs.length > 0 ? [...knownTabs] : [...DEFAULT_TAB_ORDER];
  return {
    version: 1,
    kind: 'single',
    panes: [{ id: 'p1', tab: order[0] as TabId }],
    ratios: { col: 0.5, row: 0.5 },
    focused: 'p1',
    tabOrder: order,
    hiddenTabs: [],
  };
}

function expectedPaneCount(kind: SplitLayoutKind): number {
  switch (kind) {
    case 'single':
      return 1;
    case 'cols-2':
    case 'rows-2':
      return 2;
    case 'cols-2-right-split':
    case 'cols-2-left-split':
    case 'rows-2-bottom-split':
    case 'rows-2-top-split':
      return 3;
    case 'grid-4':
      return 4;
  }
}

function nextFreePaneId(panes: readonly { id: PaneId }[]): PaneId {
  const used = new Set(panes.map((p) => p.id));
  for (const id of PANE_IDS) {
    if (!used.has(id)) return id;
  }
  return 'p4';
}

/**
 * Computes the next layout after closing `paneId`.
 * Neighbour absorbs the closed pane's space. Closing the only pane returns state unchanged.
 */
export function closePane(s: SplitLayoutState, paneId: PaneId): SplitLayoutState {
  if (s.panes.length <= 1) return s;
  const idx = s.panes.findIndex((p) => p.id === paneId);
  if (idx === -1) return s;

  const rem = s.panes.filter((p) => p.id !== paneId);
  let nextKind: SplitLayoutKind = s.kind;
  let nextPanes = rem;

  switch (s.kind) {
    case 'single':
      return s;
    case 'cols-2':
    case 'rows-2':
      nextKind = 'single';
      break;
    case 'cols-2-right-split':
      // panes: [0:left, 1:top-right, 2:bottom-right]
      if (idx === 0) {
        nextKind = 'rows-2';
        nextPanes = [rem[0]!, rem[1]!];
      } else {
        nextKind = 'cols-2';
        nextPanes = [rem[0]!, rem[1]!];
      }
      break;
    case 'cols-2-left-split':
      // panes: [0:top-left, 1:right, 2:bottom-left]
      if (idx === 1) {
        nextKind = 'rows-2';
        nextPanes = [rem[0]!, rem[1]!];
      } else {
        nextKind = 'cols-2';
        // remaining: one left pane and the right pane
        const leftPane = idx === 0 ? s.panes[2]! : s.panes[0]!;
        const rightPane = s.panes[1]!;
        nextPanes = [leftPane, rightPane];
      }
      break;
    case 'rows-2-bottom-split':
      // panes: [0:top, 1:bottom-left, 2:bottom-right]
      if (idx === 0) {
        nextKind = 'cols-2';
        nextPanes = [rem[0]!, rem[1]!];
      } else {
        nextKind = 'rows-2';
        nextPanes = [rem[0]!, rem[1]!];
      }
      break;
    case 'rows-2-top-split':
      // panes: [0:top-left, 1:top-right, 2:bottom]
      if (idx === 2) {
        nextKind = 'cols-2';
        nextPanes = [rem[0]!, rem[1]!];
      } else {
        nextKind = 'rows-2';
        nextPanes = [rem[0]!, rem[1]!];
      }
      break;
    case 'grid-4':
      // panes: [0:TL, 1:TR, 2:BL, 3:BR]
      if (idx === 0) {
        // TL closed -> BL becomes full left? Or TR becomes full top? Collapse to cols-2-right-split with BL as left
        nextKind = 'cols-2-right-split';
        nextPanes = [s.panes[2]!, s.panes[1]!, s.panes[3]!];
      } else if (idx === 2) {
        nextKind = 'cols-2-right-split';
        nextPanes = [s.panes[0]!, s.panes[1]!, s.panes[3]!];
      } else if (idx === 1) {
        nextKind = 'cols-2-left-split';
        nextPanes = [s.panes[0]!, s.panes[3]!, s.panes[2]!];
      } else {
        nextKind = 'cols-2-left-split';
        nextPanes = [s.panes[0]!, s.panes[1]!, s.panes[2]!];
      }
      break;
  }

  const focused = nextPanes.some((p) => p.id === s.focused) ? s.focused : (nextPanes[0]?.id ?? 'p1');
  return {
    ...s,
    kind: nextKind,
    panes: nextPanes,
    focused,
  };
}

function tryDropOnCleanState(
  base: SplitLayoutState,
  tab: TabId,
  target: PaneId,
  zone: DropZone,
): SplitLayoutState | null {
  const targetIdx = base.panes.findIndex((p) => p.id === target);
  if (targetIdx === -1) return null;

  if (zone === 'center') {
    const nextPanes = base.panes.map((p) => (p.id === target ? { ...p, tab } : p));
    return { ...base, panes: nextPanes, focused: target };
  }

  if (base.panes.length >= 4) return null;

  const newId = nextFreePaneId(base.panes);
  const newPane = { id: newId, tab };
  const isHoriz = zone === 'left' || zone === 'right';
  const isVert = zone === 'top' || zone === 'bottom';
  const before = zone === 'left' || zone === 'top';

  const p = base.panes;
  switch (base.kind) {
    case 'single': {
      const targetPane = p[0]!;
      return {
        ...base,
        kind: isHoriz ? 'cols-2' : 'rows-2',
        panes: before ? [newPane, targetPane] : [targetPane, newPane],
        focused: newId,
      };
    }
    case 'cols-2': {
      if (isHoriz) return null; // would create 3 columns
      const left = p[0]!;
      const right = p[1]!;
      if (targetIdx === 1) {
        return {
          ...base,
          kind: 'cols-2-right-split',
          panes: before ? [left, newPane, right] : [left, right, newPane],
          focused: newId,
        };
      }
      return {
        ...base,
        kind: 'cols-2-left-split',
        panes: before ? [newPane, right, left] : [left, right, newPane],
        focused: newId,
      };
    }
    case 'rows-2': {
      if (isVert) return null; // would create 3 rows
      const top = p[0]!;
      const bottom = p[1]!;
      if (targetIdx === 1) {
        return {
          ...base,
          kind: 'rows-2-bottom-split',
          panes: before ? [top, newPane, bottom] : [top, bottom, newPane],
          focused: newId,
        };
      }
      return {
        ...base,
        kind: 'rows-2-top-split',
        panes: before ? [newPane, top, bottom] : [top, newPane, bottom],
        focused: newId,
      };
    }
    case 'cols-2-right-split': {
      // [0:left, 1:TR, 2:BR] — only left pane can be split vertically -> grid-4
      if (targetIdx !== 0 || !isVert) return null;
      const left = p[0]!;
      const tr = p[1]!;
      const br = p[2]!;
      const tl = before ? newPane : left;
      const bl = before ? left : newPane;
      return {
        ...base,
        kind: 'grid-4',
        panes: [tl, tr, bl, br],
        focused: newId,
      };
    }
    case 'cols-2-left-split': {
      // [0:TL, 1:right, 2:BL] — only right pane can be split vertically -> grid-4
      if (targetIdx !== 1 || !isVert) return null;
      const tl = p[0]!;
      const right = p[1]!;
      const bl = p[2]!;
      const tr = before ? newPane : right;
      const br = before ? right : newPane;
      return {
        ...base,
        kind: 'grid-4',
        panes: [tl, tr, bl, br],
        focused: newId,
      };
    }
    case 'rows-2-bottom-split': {
      // [0:top, 1:BL, 2:BR] — only top pane can be split horizontally -> grid-4
      if (targetIdx !== 0 || !isHoriz) return null;
      const top = p[0]!;
      const bl = p[1]!;
      const br = p[2]!;
      const tl = before ? newPane : top;
      const tr = before ? top : newPane;
      return {
        ...base,
        kind: 'grid-4',
        panes: [tl, tr, bl, br],
        focused: newId,
      };
    }
    case 'rows-2-top-split': {
      // [0:TL, 1:TR, 2:bottom] — only bottom pane can be split horizontally -> grid-4
      if (targetIdx !== 2 || !isHoriz) return null;
      const tl = p[0]!;
      const tr = p[1]!;
      const bottom = p[2]!;
      const bl = before ? newPane : bottom;
      const br = before ? bottom : newPane;
      return {
        ...base,
        kind: 'grid-4',
        panes: [tl, tr, bl, br],
        focused: newId,
      };
    }
    case 'grid-4':
      return null;
  }
}

function prepareStateForMove(s: SplitLayoutState, tab: TabId, target: PaneId, zone: DropZone): SplitLayoutState | null {
  const existing = s.panes.find((p) => p.tab === tab);
  if (!existing) return s;
  if (existing.id === target) {
    // Dropping a tab onto its own pane: center is a no-op (valid focus), edge is disallowed
    return zone === 'center' ? s : null;
  }
  if (s.panes.length <= 1) return null;
  const afterClose = closePane(s, existing.id);
  // Target pane must still exist after closing source pane
  if (!afterClose.panes.some((p) => p.id === target)) return null;
  return afterClose;
}

export function canDrop(s: SplitLayoutState, tab: TabId, target: PaneId, zone: DropZone): boolean {
  const prepared = prepareStateForMove(s, tab, target, zone);
  if (!prepared) return false;
  return tryDropOnCleanState(prepared, tab, target, zone) !== null;
}

export function dropTab(s: SplitLayoutState, tab: TabId, target: PaneId, zone: DropZone): SplitLayoutState {
  const prepared = prepareStateForMove(s, tab, target, zone);
  if (!prepared) return s;
  const result = tryDropOnCleanState(prepared, tab, target, zone);
  return result ?? s;
}

export function paneRects(
  s: SplitLayoutState,
  w: number,
  h: number,
  gutter: number,
): Record<PaneId, PaneRect> {
  const out = {} as Record<PaneId, PaneRect>;
  const col = clampRatio(s.ratios.col);
  const row = clampRatio(s.ratios.row);
  const colTop = clampRatio(s.ratios.colTop ?? col);
  const colBottom = clampRatio(s.ratios.colBottom ?? col);
  const rowLeft = clampRatio(s.ratios.rowLeft ?? row);
  const rowRight = clampRatio(s.ratios.rowRight ?? row);

  const availW = Math.max(0, w - gutter);
  const availH = Math.max(0, h - gutter);
  const leftW = Math.round(availW * col);
  const rightW = Math.max(0, availW - leftW);
  const topH = Math.round(availH * row);
  const bottomH = Math.max(0, availH - topH);

  const p = s.panes;
  switch (s.kind) {
    case 'single':
      if (p[0]) out[p[0].id] = { x: 0, y: 0, w, h };
      break;
    case 'cols-2':
      if (p[0]) out[p[0].id] = { x: 0, y: 0, w: leftW, h };
      if (p[1]) out[p[1].id] = { x: leftW + gutter, y: 0, w: rightW, h };
      break;
    case 'rows-2':
      if (p[0]) out[p[0].id] = { x: 0, y: 0, w, h: topH };
      if (p[1]) out[p[1].id] = { x: 0, y: topH + gutter, w, h: bottomH };
      break;
    case 'cols-2-right-split': {
      const rTopH = Math.round(availH * rowRight);
      const rBotH = Math.max(0, availH - rTopH);
      if (p[0]) out[p[0].id] = { x: 0, y: 0, w: leftW, h };
      if (p[1]) out[p[1].id] = { x: leftW + gutter, y: 0, w: rightW, h: rTopH };
      if (p[2]) out[p[2].id] = { x: leftW + gutter, y: rTopH + gutter, w: rightW, h: rBotH };
      break;
    }
    case 'cols-2-left-split': {
      const lTopH = Math.round(availH * rowLeft);
      const lBotH = Math.max(0, availH - lTopH);
      if (p[0]) out[p[0].id] = { x: 0, y: 0, w: leftW, h: lTopH };
      if (p[1]) out[p[1].id] = { x: leftW + gutter, y: 0, w: rightW, h };
      if (p[2]) out[p[2].id] = { x: 0, y: lTopH + gutter, w: leftW, h: lBotH };
      break;
    }
    case 'rows-2-bottom-split': {
      const bLeftW = Math.round(availW * colBottom);
      const bRightW = Math.max(0, availW - bLeftW);
      if (p[0]) out[p[0].id] = { x: 0, y: 0, w, h: topH };
      if (p[1]) out[p[1].id] = { x: 0, y: topH + gutter, w: bLeftW, h: bottomH };
      if (p[2]) out[p[2].id] = { x: bLeftW + gutter, y: topH + gutter, w: bRightW, h: bottomH };
      break;
    }
    case 'rows-2-top-split': {
      const tLeftW = Math.round(availW * colTop);
      const tRightW = Math.max(0, availW - tLeftW);
      if (p[0]) out[p[0].id] = { x: 0, y: 0, w: tLeftW, h: topH };
      if (p[1]) out[p[1].id] = { x: tLeftW + gutter, y: 0, w: tRightW, h: topH };
      if (p[2]) out[p[2].id] = { x: 0, y: topH + gutter, w, h: bottomH };
      break;
    }
    case 'grid-4':
      if (p[0]) out[p[0].id] = { x: 0, y: 0, w: leftW, h: topH };
      if (p[1]) out[p[1].id] = { x: leftW + gutter, y: 0, w: rightW, h: topH };
      if (p[2]) out[p[2].id] = { x: 0, y: topH + gutter, w: leftW, h: bottomH };
      if (p[3]) out[p[3].id] = { x: leftW + gutter, y: topH + gutter, w: rightW, h: bottomH };
      break;
  }
  return out;
}

export function validateLayout(x: unknown, knownTabs: TabId[]): SplitLayoutState {
  const safeKnown = knownTabs.length > 0 ? knownTabs : [...DEFAULT_TAB_ORDER];
  const fallback = createDefaultLayout(safeKnown);
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return fallback;

  const raw = x as Record<string, unknown>;
  const knownSet = new Set<TabId>(safeKnown);

  const rawHidden = Array.isArray(raw['hiddenTabs'])
    ? raw['hiddenTabs'].filter((t): t is TabId => typeof t === 'string' && knownSet.has(t as TabId))
    : [];
  const hiddenSet = new Set<TabId>(rawHidden);

  // Never allow hiding every tab
  if (hiddenSet.size >= safeKnown.length) {
    hiddenSet.clear();
  }

  const rawOrder = Array.isArray(raw['tabOrder'])
    ? raw['tabOrder'].filter((t): t is TabId => typeof t === 'string' && knownSet.has(t as TabId))
    : [];
  const tabOrder: TabId[] = [];
  const seenOrder = new Set<TabId>();
  for (const t of [...rawOrder, ...safeKnown]) {
    if (!seenOrder.has(t)) {
      seenOrder.add(t);
      tabOrder.push(t);
    }
  }

  const visibleTabs = tabOrder.filter((t) => !hiddenSet.has(t));
  const kind =
    typeof raw['kind'] === 'string' && VALID_KINDS.has(raw['kind'] as SplitLayoutKind)
      ? (raw['kind'] as SplitLayoutKind)
      : 'single';

  const rawPanes = Array.isArray(raw['panes']) ? raw['panes'] : [];
  const seenTabs = new Set<TabId>();
  const seenIds = new Set<PaneId>();
  const validPanes: { id: PaneId; tab: TabId }[] = [];

  for (const entry of rawPanes) {
    if (typeof entry !== 'object' || entry === null) continue;
    const rec = entry as Record<string, unknown>;
    const id = rec['id'];
    const tab = rec['tab'];
    if (
      (id === 'p1' || id === 'p2' || id === 'p3' || id === 'p4') &&
      typeof tab === 'string' &&
      knownSet.has(tab as TabId) &&
      !hiddenSet.has(tab as TabId) &&
      !seenTabs.has(tab as TabId) &&
      !seenIds.has(id)
    ) {
      seenIds.add(id);
      seenTabs.add(tab as TabId);
      validPanes.push({ id, tab: tab as TabId });
    }
  }

  const need = expectedPaneCount(kind);
  let finalKind: SplitLayoutKind = kind;
  let finalPanes = validPanes.slice(0, need);

  if (finalPanes.length !== need) {
    // Fall back to single with first valid pane or first visible tab
    finalKind = 'single';
    const firstTab = finalPanes[0]?.tab ?? visibleTabs[0] ?? (safeKnown[0] as TabId);
    finalPanes = [{ id: 'p1', tab: firstTab }];
  }

  const rawRatios =
    typeof raw['ratios'] === 'object' && raw['ratios'] !== null
      ? (raw['ratios'] as Record<string, unknown>)
      : {};
  const ratios: SplitRatios = {
    col: clampRatio(typeof rawRatios['col'] === 'number' ? rawRatios['col'] : 0.5),
    row: clampRatio(typeof rawRatios['row'] === 'number' ? rawRatios['row'] : 0.5),
    ...(typeof rawRatios['colTop'] === 'number' ? { colTop: clampRatio(rawRatios['colTop']) } : {}),
    ...(typeof rawRatios['colBottom'] === 'number' ? { colBottom: clampRatio(rawRatios['colBottom']) } : {}),
    ...(typeof rawRatios['rowLeft'] === 'number' ? { rowLeft: clampRatio(rawRatios['rowLeft']) } : {}),
    ...(typeof rawRatios['rowRight'] === 'number' ? { rowRight: clampRatio(rawRatios['rowRight']) } : {}),
  };

  const focusedRaw = raw['focused'];
  const focused: PaneId =
    (focusedRaw === 'p1' || focusedRaw === 'p2' || focusedRaw === 'p3' || focusedRaw === 'p4') &&
    finalPanes.some((p) => p.id === focusedRaw)
      ? focusedRaw
      : (finalPanes[0]?.id ?? 'p1');

  return {
    version: 1,
    kind: finalKind,
    panes: finalPanes,
    ratios,
    focused,
    tabOrder,
    hiddenTabs: [...hiddenSet],
  };
}

export function focusNextPane(s: SplitLayoutState): SplitLayoutState {
  if (s.panes.length <= 1) return s;
  const idx = s.panes.findIndex((p) => p.id === s.focused);
  const next = s.panes[(idx + 1) % s.panes.length]!;
  return { ...s, focused: next.id };
}
