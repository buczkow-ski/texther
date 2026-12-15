// spec: PLAN Phase 1
export interface DebouncedFn<Args extends unknown[]> {
  (...args: Args): void;
  cancel(): void;
  flush(): void;
}

export function debounce<Args extends unknown[]>(
  fn: (...args: Args) => void,
  waitMs: number,
): DebouncedFn<Args> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastArgs: Args | null = null;

  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    lastArgs = null;
  };

  const flush = (): void => {
    if (timer !== null && lastArgs !== null) {
      clearTimeout(timer);
      timer = null;
      const args = lastArgs;
      lastArgs = null;
      fn(...args);
    }
  };

  const wrapped = ((...args: Args): void => {
    lastArgs = args;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const toCall = lastArgs;
      lastArgs = null;
      if (toCall) fn(...toCall);
    }, waitMs);
  }) as DebouncedFn<Args>;

  wrapped.cancel = cancel;
  wrapped.flush = flush;
  return wrapped;
}

export function throttle<Args extends unknown[]>(
  fn: (...args: Args) => void,
  intervalMs: number,
): DebouncedFn<Args> {
  let lastRun = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingArgs: Args | null = null;

  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pendingArgs = null;
  };

  const flush = (): void => {
    if (pendingArgs !== null) {
      cancel();
      lastRun = Date.now();
      fn(...pendingArgs);
    }
  };

  const wrapped = ((...args: Args): void => {
    const now = Date.now();
    const remaining = intervalMs - (now - lastRun);
    if (remaining <= 0) {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingArgs = null;
      lastRun = now;
      fn(...args);
    } else {
      pendingArgs = args;
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          lastRun = Date.now();
          const a = pendingArgs;
          pendingArgs = null;
          if (a) fn(...a);
        }, remaining);
      }
    }
  }) as DebouncedFn<Args>;

  wrapped.cancel = cancel;
  wrapped.flush = flush;
  return wrapped;
}
