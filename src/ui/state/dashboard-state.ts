import { effect, signal } from "@preact/signals";
import type { HistorySummaryDto } from "../../shared/dto";
import { createAggregator } from "../../shared/stats/aggregator";
import type { StatsSnapshot, TimeBin } from "../../shared/stats/types";
import { history } from "./bg-client";
import type { Predicate } from "../../shared/filter/query";
import { filterInput, activePredicate } from "./history-filter";
import { onHistoryChange } from "./history-events";
import { pickSection } from "./nav";

export type Range = 5 | 15 | 60;
export const RANGES: readonly Range[] = [5, 15, 60];
/** About four redraws a second, however fast requests arrive. */
export const TICK_MS = 250;

export const range = signal<Range>(5);
/** When on, the dashboard counts only what History's current filter shows. */
export const followFilter = signal(false);

export type DashboardView = { stats: StatsSnapshot; bins: TimeBin[]; now: number };
export const view = signal<DashboardView | null>(null);

/** Shows a chart segment in History: sets its filter query and switches to that tab. */
export function applyToHistory(query: string): void {
  filterInput.value = query;
  pickSection("History");
}

let clockFn: () => number = Date.now;
const agg = createAggregator<HistorySummaryDto>({ clock: () => clockFn() });
let dirty = true;
let filterInUse: Predicate | null = null;

const rebuild = (): void => {
  agg.rebuild(history.peek().byId.values(), filterInUse);
  dirty = true;
};

// Always listening, so the session totals keep counting while another tab is showing.
onHistoryChange((change) => {
  if (change.kind === "reset") return rebuild();
  agg.apply(change.upserts);
  agg.remove(change.evicted);
  dirty = true;
});

// Only Follow filter makes the predicate matter, so a regex answer arriving does not trigger a pass otherwise.
effect(() => {
  const next = followFilter.value ? activePredicate.value : null;
  if (next === filterInUse) return;
  filterInUse = next;
  rebuild();
});
effect(() => {
  void range.value;
  dirty = true;
});

/** Publishes a view at most every TICK_MS, and only when something changed or a new second began. */
export function startDashboard(clock: () => number = Date.now): () => void {
  clockFn = clock;
  let lastSecond = -1;
  dirty = true;
  const tick = (): void => {
    const now = clock();
    const second = Math.floor(now / 1000);
    if (!dirty && second === lastSecond) return;
    dirty = false;
    lastSecond = second;
    view.value = { stats: agg.snapshot(), bins: agg.series(range.peek()), now };
  };
  tick();
  const timer = setInterval(tick, TICK_MS);
  return () => {
    clearInterval(timer);
    clockFn = Date.now;
  };
}
