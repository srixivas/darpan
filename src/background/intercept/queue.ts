import { createDraftMarks } from "./draft-marks";
import { toRecord } from "./paused";
import type { PausedItem, PausedStore } from "./types";

/** Most pauses held at once; past it new pauses are continued at once (a hostile page can flood). */
export const DEFAULT_MAX_QUEUE = 500;

const noop = (): void => undefined;

export interface PausedQueue {
  get(id: string): PausedItem | undefined;
  ids(): string[];
  items(): PausedItem[];
  /** The cap is reached: a new pause must be continued, not added. */
  full(): boolean;
  add(item: PausedItem): void;
  /** Replaces a queued item in place (same position); a no-op once it has left the queue. */
  update(id: string, fn: (i: PausedItem) => PausedItem): void;
  remove(pred: (i: PausedItem) => boolean): void;
  /** Counts a pause that was continued because the queue was full. */
  overflowed(): void;
  /** Pauses continued unqueued since the queue was last empty. */
  overflow(): number;
  /** Marks or unmarks an unsent edit of a queued item on one UI surface. */
  setDraft(id: string, owner: object, edited: boolean): void;
  /** Whether an item has a draft, optionally excluding one surface's own mark. */
  hasDraft(id: string, excluding?: object): boolean;
  forgetDrafts(owner: object): void;
  /** Persists, badges and notifies the current queue. */
  changed(): void;
  /** Whether all queue changes made before this call reached the pause store. */
  saved(): Promise<boolean>;
  /** Notifies listeners without touching the store (state changes). */
  notify(): void;
  onChange(l: () => void): () => void;
}

/**
 * Pauses in arrival order, at most `cap` of them. Every change is persisted, so a restarted service
 * worker can release what was paused. Writes are coalesced: at most one is in flight and the next
 * one stores the latest snapshot, so a burst of pauses costs one or two writes, never one each.
 * None lands before `ready` (the load of the previous lifetime's records), so those are never
 * overwritten unread. Nothing waits for a write: a release never blocks on storage.
 */
export function createPausedQueue(deps: {
  store: PausedStore;
  badge: (count: number) => void;
  ready: Promise<unknown>;
  cap?: number;
}): PausedQueue {
  const cap = deps.cap ?? DEFAULT_MAX_QUEUE;
  const queue = new Map<string, PausedItem>();
  const listeners = new Set<() => void>();
  const drafts = createDraftMarks();
  const ready = deps.ready.then(noop, noop);
  let dirty = false;
  let writing = false;
  let badgeQueued = false;
  let overflow = 0;
  let version = 0;
  let persistedVersion = 0;
  const saveWaiters: Array<{ version: number; resolve: (saved: boolean) => void }> = [];

  function showCount(): void {
    try {
      deps.badge(queue.size);
    } catch {
      // the badge is cosmetic
    }
  }

  /** Once per burst: the count after it is all that matters. */
  function badge(): void {
    if (badgeQueued) return;
    badgeQueued = true;
    queueMicrotask(() => {
      badgeQueued = false;
      showCount();
    });
  }

  function notify(): void {
    for (const l of listeners) {
      try {
        l();
      } catch {
        // a faulty listener must not break interception
      }
    }
  }

  const records = () =>
    [...queue.values()].flatMap((i) => ("tabId" in i.target ? [toRecord(i, i.target.tabId)] : []));

  async function write(): Promise<void> {
    // Also lets a synchronous burst of changes land before the snapshot is taken.
    await ready;
    while (dirty) {
      dirty = false;
      const savingVersion = version;
      const saved = await deps.store.save(records()).then(
        () => true,
        () => false,
      );
      if (saved) persistedVersion = savingVersion;
    }
    writing = false;
    for (const waiter of saveWaiters.splice(0)) {
      waiter.resolve(persistedVersion >= waiter.version);
    }
  }

  function persist(): void {
    version++;
    dirty = true;
    if (writing) return;
    writing = true;
    void write();
  }

  function changed(): void {
    persist();
    notify();
    badge();
  }

  // A restarted worker must not keep showing the previous lifetime's count.
  showCount();

  return {
    get: (id) => queue.get(id),
    ids: () => [...queue.keys()],
    items: () => [...queue.values()],
    full: () => queue.size >= cap,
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
        if (!pred(item) || !queue.delete(id)) continue;
        drafts.clear(id);
        any = true;
      }
      if (!any) return;
      if (queue.size === 0) overflow = 0;
      changed();
    },
    overflowed() {
      overflow++;
      notify();
    },
    overflow: () => overflow,
    setDraft(id, owner, edited) {
      if (queue.has(id) && drafts.set(id, owner, edited)) notify();
    },
    hasDraft: (id, excluding) => drafts.has(id, excluding),
    forgetDrafts(owner) {
      if (drafts.forget(owner)) notify();
    },
    changed,
    saved() {
      const target = version;
      if (!writing && !dirty) return Promise.resolve(persistedVersion >= target);
      return new Promise((resolve) => saveWaiters.push({ version: target, resolve }));
    },
    notify,
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
