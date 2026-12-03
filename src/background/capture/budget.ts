export interface BodyBudget {
  /** Records the body bytes an entry holds now (0 stops tracking it). */
  set(id: number, bytes: number): void;
  /** Entries to strip, oldest tracked first, until the total fits; they are no longer tracked. */
  evict(): number[];
  readonly total: number;
  readonly size: number;
  clear(): void;
}

/**
 * Total-bytes bookkeeping for retained bodies. Order is first-tracked first, which follows
 * request order closely enough to give an oldest-first policy without sorting.
 */
export function createBodyBudget(maxBytes: number): BodyBudget {
  const held = new Map<number, number>();
  let total = 0;

  return {
    set(id, bytes) {
      total -= held.get(id) ?? 0;
      if (bytes > 0) {
        held.set(id, bytes);
        total += bytes;
      } else {
        held.delete(id);
      }
    },
    evict() {
      const out: number[] = [];
      for (const [id, bytes] of held) {
        if (total <= maxBytes) break;
        held.delete(id);
        total -= bytes;
        out.push(id);
      }
      return out;
    },
    get total() {
      return total;
    },
    get size() {
      return held.size;
    },
    clear() {
      held.clear();
      total = 0;
    },
  };
}
