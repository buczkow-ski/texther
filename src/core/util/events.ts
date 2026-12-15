// spec: ARCHITECTURE §2.1, §7
export interface EventEmitter<E extends object> {
  on<K extends keyof E>(type: K, handler: (payload: E[K]) => void): () => void;
  once<K extends keyof E>(type: K, handler: (payload: E[K]) => void): () => void;
  emit<K extends keyof E>(type: K, payload: E[K]): void;
  clear(): void;
}

export function createEventEmitter<E extends object>(): EventEmitter<E> {
  const listeners = new Map<keyof E, Set<(payload: never) => void>>();

  const on = <K extends keyof E>(type: K, handler: (payload: E[K]) => void): (() => void) => {
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    const fn = handler as (payload: never) => void;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  };

  const once = <K extends keyof E>(type: K, handler: (payload: E[K]) => void): (() => void) => {
    const off = on(type, (payload) => {
      off();
      handler(payload);
    });
    return off;
  };

  const emit = <K extends keyof E>(type: K, payload: E[K]): void => {
    const set = listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      (fn as (p: E[K]) => void)(payload);
    }
  };

  const clear = (): void => {
    listeners.clear();
  };

  return { on, once, emit, clear };
}
