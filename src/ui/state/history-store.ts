import type { HistorySummaryDto } from "../../shared/dto";

export type HistoryStore = { byId: ReadonlyMap<number, HistorySummaryDto>; ids: readonly number[] };

/** Matches the background ring capacity; the oldest ids go first. */
export const MAX_ENTRIES = 5000;

export const emptyStore = (): HistoryStore => ({ byId: new Map(), ids: [] });

export function historySummaries(store: HistoryStore): HistorySummaryDto[] {
  const out: HistorySummaryDto[] = [];
  for (const id of store.ids) {
    const row = store.byId.get(id);
    if (row) out.push(row);
  }
  return out;
}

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
  if (ids.length > MAX_ENTRIES) {
    const drop = ids.length - MAX_ENTRIES;
    for (const id of ids.slice(0, drop)) byId.delete(id);
    ids = ids.slice(drop);
  }
  return { byId, ids };
}

/** Ports deliver in order and the hub builds snapshots synchronously, so a snapshot is authoritative. */
export function applySnapshot(entries: HistorySummaryDto[]): HistoryStore {
  return applyUpserts(emptyStore(), entries);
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

/** Ids `before` held that `after` no longer has; eviction only ever takes the oldest, so this walks the front. */
export function evictedIds(before: HistoryStore, after: HistoryStore): number[] {
  const first = after.ids[0];
  const out: number[] = [];
  for (const id of before.ids) {
    if (first !== undefined && id >= first) break;
    if (!after.byId.has(id)) out.push(id);
  }
  return out;
}
