import type { HistorySummaryDto } from "../../shared/dto";

export type HistoryStore = { byId: ReadonlyMap<number, HistorySummaryDto>; ids: readonly number[] };

export const emptyStore = (): HistoryStore => ({ byId: new Map(), ids: [] });

/** Insert or replace by id, keeping `ids` sorted. Safe to apply in any order, any number of times. */
export function applyUpserts(store: HistoryStore, upserts: HistorySummaryDto[]): HistoryStore {
  if (upserts.length === 0) return store;
  const byId = new Map(store.byId);
  let ids = store.ids as number[];
  let copied = false;
  for (const u of upserts) {
    if (!byId.has(u.id)) {
      if (!copied) {
        ids = ids.slice();
        copied = true;
      }
      const last = ids[ids.length - 1];
      if (last === undefined || u.id > last) ids.push(u.id);
      else ids.splice(lowerBound(ids, u.id), 0, u.id);
    }
    byId.set(u.id, u);
  }
  return { byId, ids };
}

/**
 * Default merges: upserts that raced ahead of the snapshot reply must survive. With `replace`
 * the snapshot is authoritative (used after a clear, where older upserts are stale).
 */
export function applySnapshot(
  store: HistoryStore,
  entries: HistorySummaryDto[],
  opts: { replace?: boolean } = {},
): HistoryStore {
  return applyUpserts(opts.replace ? emptyStore() : store, entries);
}

function lowerBound(ids: number[], id: number): number {
  let lo = 0;
  let hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((ids[mid] as number) < id) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
