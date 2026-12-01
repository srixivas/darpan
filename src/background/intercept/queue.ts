import { toRecord } from "./paused";
import type { PausedItem, PausedStore } from "./types";

const noop = (): void => undefined;

export interface PausedQueue {
  get(id: string): PausedItem | undefined;
  ids(): string[];
  items(): PausedItem[];
  add(item: PausedItem): void;
  /** Replaces a queued item in place (same position); a no-op once it has left the queue. */
  update(id: string, fn: (i: PausedItem) => PausedItem): void;
  remove(pred: (i: PausedItem) => boolean): void;
  /** Persists, badges and notifies the current queue. */
  changed(): void;
  /** Notifies listeners without touching the store (state changes). */
  notify(): void;
  onChange(l: () => void): () => void;
}

/**
 * Pauses in arrival order. Every change is persisted, so a restarted service worker can release
 * what was paused; writes are chained so they land in order, and none lands before `ready` (the
 * load of the previous lifetime's records) so those are never overwritten unread.
 */
export function createPausedQueue(deps: {
  store: PausedStore;
  badge: (count: number) => void;
  ready: Promise<unknown>;
}): PausedQueue {
  const queue = new Map<string, PausedItem>();
  const listeners = new Set<() => void>();
  let saving: Promise<void> = deps.ready.then(noop, noop);

  const badge = (count: number): void => {
    try {
      deps.badge(count);
    } catch {
      // the badge is cosmetic
    }
  };

  function notify(): void {
    for (const l of listeners) {
      try {
        l();
      } catch {
        // a faulty listener must not break interception
      }
    }
  }

  function changed(): void {
    const items = [...queue.values()];
    const records = items.flatMap((i) =>
      "tabId" in i.target ? [toRecord(i, i.target.tabId)] : [],
    );
    saving = saving.then(() => deps.store.save(records)).catch(noop);
    notify();
    badge(items.length);
  }

  // A restarted worker must not keep showing the previous lifetime's count.
  badge(0);

  return {
    get: (id) => queue.get(id),
    ids: () => [...queue.keys()],
    items: () => [...queue.values()],
    add(item) {
      queue.set(item.id, item);
      changed();
    },
    update(id, fn) {
      const item = queue.get(id);
      if (!item) return;
      queue.set(id, fn(item));
      changed();
    },
    remove(pred) {
      let any = false;
      for (const [id, item] of queue) {
        if (pred(item)) any = queue.delete(id) || any;
      }
      if (any) changed();
    },
    changed,
    notify,
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
