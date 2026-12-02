import type { HistorySummaryDto } from "../../shared/dto";

/** What changed in the history store, so a consumer can stay incremental instead of rescanning it. */
export type HistoryChange =
  { kind: "upserts"; upserts: HistorySummaryDto[]; evicted: number[] } | { kind: "reset" };

type Listener = (change: HistoryChange) => void;
const listeners = new Set<Listener>();

export function onHistoryChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitHistoryChange(change: HistoryChange): void {
  for (const fn of listeners) fn(change);
}
