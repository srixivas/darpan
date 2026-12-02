import { effect, signal } from "@preact/signals";
import type { HistorySummaryDto } from "../../shared/dto";
import { createAggregator } from "../../shared/stats/aggregator";
import type { StatsSnapshot, TimeBin } from "../../shared/stats/types";
import { history } from "./bg-client";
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

/**
 * Feeds the aggregator from history changes while the dashboard is open and publishes a view at
 * most every TICK_MS, and only when something changed or the clock moved to a new second.
 */
export function startDashboard(clock: () => number = Date.now): () => void {
  const agg = createAggregator<HistorySummaryDto>({ clock });
  let dirty = true;
  let lastSecond = -1;

  const rebuild = (): void => {
    const p = followFilter.peek() ? activePredicate.peek() : null;
    agg.rebuild(history.peek().byId.values(), p);
    dirty = true;
  };
  const stopFeed = onHistoryChange((change) => {
    if (change.kind === "reset") return rebuild();
    agg.remove(change.evicted);
    agg.apply(change.upserts);
    dirty = true;
  });
  // Runs now and whenever the follow switch or the compiled filter changes.
  const stopFilter = effect(() => {
    void followFilter.value;
    void activePredicate.value;
    rebuild();
  });
  const stopRange = effect(() => {
    void range.value;
    dirty = true;
  });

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
    stopFeed();
    stopFilter();
    stopRange();
  };
}
