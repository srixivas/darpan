export interface Ring<T extends { id: number }> {
  /** Appends; returns entries evicted from the front. */
  push(e: T): T[];
  get(id: number): T | undefined;
  /** Replaces the entry (entries are immutable) and returns the new one. */
  update(id: number, fn: (e: T) => T): T | undefined;
  entries(): readonly T[];
  clear(): void;
}

/**
 * Capacity-bounded circular buffer. Ids are consecutive, so lookup is an offset from the oldest id;
 * push and eviction are O(1) (no shifting of the 5000 slots on every request).
 */
export function createRing<T extends { id: number }>(requested: number): Ring<T> {
  const capacity = Math.max(1, requested);
  const slots: (T | undefined)[] = [];
  let head = 0; // slot of the oldest entry
  let count = 0;
  let firstId = 0;
  let snapshot: readonly T[] | undefined;

  const slotOf = (id: number): number | undefined => {
    const offset = id - firstId;
    return count > 0 && offset >= 0 && offset < count ? (head + offset) % capacity : undefined;
  };

  return {
    push(e: T): T[] {
      snapshot = undefined;
      const evicted: T[] = [];
      if (count === capacity) {
        const old = slots[head] as T;
        evicted.push(old);
        slots[head] = undefined;
        head = (head + 1) % capacity;
        firstId = old.id + 1;
        count--;
      }
      if (count === 0) {
        head = 0;
        firstId = e.id;
      }
      slots[(head + count) % capacity] = e;
      count++;
      return evicted;
    },
    get(id: number): T | undefined {
      const at = slotOf(id);
      return at === undefined ? undefined : slots[at];
    },
    update(id: number, fn: (e: T) => T): T | undefined {
      const at = slotOf(id);
      const old = at === undefined ? undefined : slots[at];
      if (at === undefined || !old) return undefined;
      const next = fn(old);
      slots[at] = next;
      snapshot = undefined;
      return next;
    },
    entries(): readonly T[] {
      if (snapshot) return snapshot;
      const out: T[] = new Array<T>(count);
      for (let i = 0; i < count; i++) out[i] = slots[(head + i) % capacity] as T;
      return (snapshot = out);
    },
    clear(): void {
      slots.length = 0;
      head = 0;
      count = 0;
      snapshot = undefined;
    },
  };
}
