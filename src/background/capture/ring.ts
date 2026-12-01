export interface Ring<T extends { id: number }> {
  /** Appends; returns entries evicted from the front. */
  push(e: T): T[];
  get(id: number): T | undefined;
  /** Replaces the entry (entries are immutable) and returns the new one. */
  update(id: number, fn: (e: T) => T): T | undefined;
  entries(): readonly T[];
  clear(): void;
}

/** Capacity-bounded entry list. Ids are consecutive, so lookup is an offset, not a scan. */
export function createRing<T extends { id: number }>(capacity: number): Ring<T> {
  let items: T[] = [];
  let snapshot: readonly T[] | undefined;
  return {
    /** Appends; returns entries evicted from the front. */
    push(e: T): T[] {
      items.push(e);
      snapshot = undefined;
      return items.length > capacity ? items.splice(0, items.length - capacity) : [];
    },
    get(id: number): T | undefined {
      const first = items[0];
      return first ? items[id - first.id] : undefined;
    },
    /** Replaces the entry (entries are immutable) and returns the new one. */
    update(id: number, fn: (e: T) => T): T | undefined {
      const first = items[0];
      const old = first && items[id - first.id];
      if (!old) return undefined;
      const next = fn(old);
      items[id - (first?.id ?? 0)] = next;
      snapshot = undefined;
      return next;
    },
    entries(): readonly T[] {
      return (snapshot ??= items.slice());
    },
    clear(): void {
      items = [];
      snapshot = undefined;
    },
  };
}
