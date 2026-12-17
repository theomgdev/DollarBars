import { useSyncExternalStore } from 'react';

/**
 * A tiny observable store. State is replaced, never mutated, so a selector that returns
 * part of it can be compared by reference.
 */
export interface Store<T> {
  get: () => T;
  set: (next: T | ((current: T) => T)) => void;
  patch: (partial: Partial<T> | ((current: T) => Partial<T>)) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  const set: Store<T>['set'] = (next) => {
    const value = typeof next === 'function' ? (next as (current: T) => T)(state) : next;
    if (Object.is(value, state)) return;
    state = value;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: () => state,
    set,
    patch: (partial) => set((current) => ({ ...current, ...(typeof partial === 'function' ? partial(current) : partial) })),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useStore<T, S = T>(store: Store<T>, select: (state: T) => S = (state) => state as unknown as S): S {
  return useSyncExternalStore(store.subscribe, () => select(store.get()), () => select(store.get()));
}

let persistenceSuspended = false;

/** Stops every store from writing, so a restored backup isn't overwritten before the reload. */
export function suspendPersistence(): void {
  persistenceSuspended = true;
}

/** A store saved to localStorage under `key`, merged over `fallback` when read. */
export function persistentStore<T extends object>(key: string, fallback: T, sanitize: (value: T) => T = (value) => value): Store<T> {
  let initial = fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw) initial = sanitize({ ...fallback, ...JSON.parse(raw) });
  } catch {
    initial = fallback;
  }
  const store = createStore(initial);
  let timer: ReturnType<typeof setTimeout> | undefined;
  store.subscribe(() => {
    if (timer) clearTimeout(timer);
    // Writes are batched: a dragged drawing or a stream of fills shouldn't hit storage 60 times a second.
    timer = setTimeout(() => {
      if (persistenceSuspended) return;
      try {
        localStorage.setItem(key, JSON.stringify(store.get()));
      } catch {
        // Private mode or full storage: the state still works for this visit.
      }
    }, 150);
  });
  window.addEventListener('pagehide', () => {
    if (persistenceSuspended) return;
    try {
      localStorage.setItem(key, JSON.stringify(store.get()));
    } catch {
      // ignore
    }
  });
  return store;
}

let counter = 0;
export function uid(prefix = 'id'): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
