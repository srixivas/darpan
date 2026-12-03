import { createDraftMarks } from "./draft-marks";
import { toRecord } from "./paused";
import type { PausedItem, PausedStore } from "./types";

/** Most pauses held at once; past it new pauses are continued at once (a hostile page can flood). */
export const DEFAULT_MAX_QUEUE = 500;

/** Shortest time between two storage writes: a flood costs a few writes a second, not one each. */
export const WRITE_INTERVAL_MS = 250;
/**
 * Shortest time between writes while a body read waits for its record: the read must not start
 * before its `terminate` record is stored (a stuck read can only be failed, never continued, by a
 * restarted worker), so such an item is persisted on a short leading edge.
 */
export const URGENT_WRITE_INTERVAL_MS = 50;
/** How soon the overflow count is announced again while a flood keeps adding to it. */
const OVERFLOW_NOTIFY_MS = 100;

const noop = (): void => undefined;

export interface PausedQueue {
  get(id: string): PausedItem | undefined;
  ids(): string[];
  items(): PausedItem[];
  /** The cap (plus `reserve` extra places) is reached: a new pause must be continued, not added. */
  full(reserve?: number): boolean;
  add(item: PausedItem): void;
  /**
   * Replaces a queued item in place (same position); a no-op once it has left the queue. Only a
   * change to what the store keeps (see `toRecord`) is persisted: a loaded body is not.
   */
  update(id: string, fn: (i: PausedItem) => PausedItem): void;
  /** Removes one item: O(1). */
  removeId(id: string): void;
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
  /**
   * Whether all queue changes made before this call reached the pause store. False when the write
   * failed or did not land within `maxWaitMs`: the caller must not start work (a body read) that
   * recovery could not undo without the record.
   */
  saved(maxWaitMs?: number): Promise<boolean>;
  /** Notifies listeners without touching the store (state changes). */
  notify(): void;
  onChange(l: () => void): () => void;
}

/**
 * Pauses in arrival order, at most `cap` of them. Changes are persisted so a restarted service
 * worker can release what was paused. Writes are throttled and coalesced: at most one is in
 * flight, two are at least `writeIntervalMs` apart, and each stores the latest snapshot. None lands
 * before `ready` (the load of the previous lifetime's records), so those are never overwritten
 * unread. A release never blocks on storage.
 */
export function createPausedQueue(deps: {
  store: PausedStore;
  badge: (count: number) => void;
  ready: Promise<unknown>;
  cap?: number;
  writeIntervalMs?: number;
}): PausedQueue {
  const cap = deps.cap ?? DEFAULT_MAX_QUEUE;
  const interval = deps.writeIntervalMs ?? WRITE_INTERVAL_MS;
  const queue = new Map<string, PausedItem>();
  const listeners = new Set<() => void>();
  const drafts = createDraftMarks();
  const ready = deps.ready.then(noop, noop);
  let dirty = false;
  let urgent = false;
  let writing = false;
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastWriteAt = -Infinity;
  let badgeQueued = false;
  let overflow = 0;
  let overflowTimer: ReturnType<typeof setTimeout> | undefined;
  let version = 0;
  let persistedVersion = 0;
  const saveWaiters = new Set<{ version: number; resolve: (saved: boolean) => void }>();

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

  /** Resolves the waiters this write covered; a failed write fails them. */
  function settleWaiters(savedVersion: number, ok: boolean): void {
    for (const w of saveWaiters) {
      if (w.version > savedVersion) continue;
      saveWaiters.delete(w);
      w.resolve(ok);
    }
  }

  async function write(): Promise<void> {
    // Also lets a synchronous burst of changes land before the snapshot is taken.
    await ready;
    dirty = false;
    urgent = false;
    const savingVersion = version;
    lastWriteAt = Date.now();
    const ok = await deps.store.save(records()).then(
      () => true,
      () => false,
    );
    if (ok) persistedVersion = savingVersion;
    writing = false;
    settleWaiters(savingVersion, ok);
    if (dirty) schedule();
  }

  function schedule(): void {
    if (writing) return;
    const wait =
      lastWriteAt + (urgent ? Math.min(interval, URGENT_WRITE_INTERVAL_MS) : interval) - Date.now();
    clearTimeout(writeTimer);
    writeTimer = undefined;
    if (wait <= 0) {
      writing = true;
      void write();
      return;
    }
    writeTimer = setTimeout(() => {
      writeTimer = undefined;
      schedule();
    }, wait);
  }

  function persist(soon: boolean): void {
    version++;
    dirty = true;
    if (soon) urgent = true;
    schedule();
  }

  function changed(soon = false): void {
    persist(soon);
    notify();
    badge();
  }

  const stored = (item: PausedItem): string => JSON.stringify(toRecord(item, 0));

  // A restarted worker must not keep showing the previous lifetime's count.
  showCount();

  return {
    get: (id) => queue.get(id),
    ids: () => [...queue.keys()],
    items: () => [...queue.values()],
    full: (reserve = 0) => queue.size >= cap + reserve,
    add(item) {
      queue.set(item.id, item);
      changed(item.readPending === true);
    },
    update(id, fn) {
      const item = queue.get(id);
      if (!item) return;
      const next = fn(item);
      queue.set(id, next);
      if (stored(item) !== stored(next)) changed(next.readPending === true);
      else notify();
    },
    removeId(id) {
      if (!queue.delete(id)) return;
      drafts.clear(id);
      if (queue.size === 0) overflow = 0;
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
      if (overflowTimer !== undefined) return;
      notify();
      overflowTimer = setTimeout(() => {
        overflowTimer = undefined;
        notify();
      }, OVERFLOW_NOTIFY_MS);
    },
    overflow: () => overflow,
    setDraft(id, owner, edited) {
      if (queue.has(id) && drafts.set(id, owner, edited)) notify();
    },
    hasDraft: (id, excluding) => drafts.has(id, excluding),
    forgetDrafts(owner) {
      if (drafts.forget(owner)) notify();
    },
    changed: () => changed(),
    saved(maxWaitMs = 1000) {
      const target = version;
      if (!writing && !dirty) return Promise.resolve(persistedVersion >= target);
      return new Promise((resolve) => {
        const waiter = {
          version: target,
          resolve: (saved: boolean) => {
            clearTimeout(timer);
            resolve(saved);
          },
        };
        const timer = setTimeout(() => {
          saveWaiters.delete(waiter);
          resolve(false);
        }, maxWaitMs);
        saveWaiters.add(waiter);
      });
    },
    notify,
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
