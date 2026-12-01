import type { HistoryEntry } from "./types";

/** Capacity-bounded entry list. Ids are consecutive, so lookup is an offset, not a scan. */
export function createRing(capacity: number) {
  let items: HistoryEntry[] = [];
  let snapshot: readonly HistoryEntry[] | undefined;
  return {
    /** Appends; returns entries evicted from the front. */
    push(e: HistoryEntry): HistoryEntry[] {
      items.push(e);
      snapshot = undefined;
      return items.length > capacity ? items.splice(0, items.length - capacity) : [];
    },
    get(id: number): HistoryEntry | undefined {
      const first = items[0];
      return first ? items[id - first.id] : undefined;
    },
    /** Replaces the entry (entries are immutable) and returns the new one. */
    update(id: number, fn: (e: HistoryEntry) => HistoryEntry): HistoryEntry | undefined {
      const first = items[0];
      const old = first && items[id - first.id];
      if (!old) return undefined;
      const next = fn(old);
      items[id - (first?.id ?? 0)] = next;
      snapshot = undefined;
      return next;
    },
    entries(): readonly HistoryEntry[] {
      return (snapshot ??= items.slice());
    },
    clear(): void {
      items = [];
      snapshot = undefined;
    },
  };
}
