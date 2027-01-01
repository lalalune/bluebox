import { useSyncExternalStore } from "react";

export interface Store<T> {
  readonly get: () => T;
  readonly show: (next: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(first: T, onNobody: () => void): Store<T> {
  const listeners = new Set<() => void>();
  let value = first;
  return {
    get: () => value,
    show: (next) => {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) onNobody();
      };
    },
  };
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
