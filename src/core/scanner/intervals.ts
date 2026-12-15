// spec: FEATURES §13.1 (Tick-precision interval algebra for Scanner checks)

export interface TickInterval {
  start: bigint;
  end: bigint;
}

/** Filters empty/inverted intervals and sorts by start ascending. */
export function normalizeIntervals(intervals: readonly TickInterval[]): TickInterval[] {
  const valid: TickInterval[] = [];
  for (const iv of intervals) {
    if (iv.end > iv.start) {
      valid.push({ start: iv.start, end: iv.end });
    }
  }
  valid.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  return valid;
}

/** Merges overlapping or contiguous intervals into minimal disjoint sorted intervals. */
export function unionIntervals(intervals: readonly TickInterval[]): TickInterval[] {
  const sorted = normalizeIntervals(intervals);
  if (sorted.length <= 1) return sorted;
  const out: TickInterval[] = [{ ...sorted[0]! }];
  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i]!;
    const prev = out[out.length - 1]!;
    if (curr.start <= prev.end) {
      if (curr.end > prev.end) prev.end = curr.end;
    } else {
      out.push({ ...curr });
    }
  }
  return out;
}

/** Computes `[bounds.start, bounds.end] \ union(covered)`. */
export function complementIntervals(
  covered: readonly TickInterval[],
  bounds: TickInterval,
): TickInterval[] {
  if (bounds.end <= bounds.start) return [];
  const merged = unionIntervals(covered);
  const gaps: TickInterval[] = [];
  let cursor = bounds.start;

  for (const iv of merged) {
    if (iv.end <= bounds.start) continue;
    if (iv.start >= bounds.end) break;
    const clampedStart = iv.start < bounds.start ? bounds.start : iv.start;
    const clampedEnd = iv.end > bounds.end ? bounds.end : iv.end;
    if (clampedStart > cursor) {
      gaps.push({ start: cursor, end: clampedStart });
    }
    if (clampedEnd > cursor) {
      cursor = clampedEnd;
    }
  }

  if (cursor < bounds.end) {
    gaps.push({ start: cursor, end: bounds.end });
  }
  return gaps;
}

/** Returns the overlapping duration in ticks between two intervals (0n if disjoint). */
export function overlapTicks(a: TickInterval, b: TickInterval): bigint {
  const lo = a.start > b.start ? a.start : b.start;
  const hi = a.end < b.end ? a.end : b.end;
  return hi > lo ? hi - lo : 0n;
}

/** Returns true iff `outer` intervals collectively cover the entire `[target.start, target.end]`. */
export function isFullyCoveredBy(
  target: TickInterval,
  covering: readonly TickInterval[],
): boolean {
  if (target.end <= target.start) return true;
  return complementIntervals(covering, target).length === 0;
}
