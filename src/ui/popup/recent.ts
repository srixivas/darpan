import type { HistorySummaryDto } from "../../shared/dto";

export const RECENT_MAX = 20;

/** Newest first; `ids` is sorted ascending. */
export function lastEntries(
  ids: readonly number[],
  byId: ReadonlyMap<number, HistorySummaryDto>,
  max = RECENT_MAX,
): HistorySummaryDto[] {
  const out: HistorySummaryDto[] = [];
  for (let i = ids.length - 1; i >= 0 && out.length < max; i--) {
    const e = byId.get(ids[i] as number);
    if (e) out.push(e);
  }
  return out;
}
