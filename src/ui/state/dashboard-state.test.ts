import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effect } from "@preact/signals";
import type { HistorySummaryDto } from "../../shared/dto";
import { history } from "./bg-client";
import { emitHistoryChange } from "./history-events";
import { filterInput } from "./history-filter";
import { applySnapshot, applyUpserts, emptyStore } from "./history-store";
import {
  applyToHistory,
  followFilter,
  range,
  startDashboard,
  TICK_MS,
  view,
} from "./dashboard-state";
import { section } from "./nav";

const T0 = 1_700_000_000_000;
let now = T0;

const row = (id: number, status = 200): HistorySummaryDto => ({
  id,
  requestId: `r${id}`,
  contextType: "page",
  resourceType: "Fetch",
  startedAt: now,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  method: "GET",
  url: "https://example.com/a",
  status,
});

const load = (rows: HistorySummaryDto[]): void => {
  history.value = applySnapshot(rows);
  emitHistoryChange({ kind: "reset" });
};

beforeEach(() => {
  vi.useFakeTimers();
  now = T0;
  history.value = emptyStore();
  emitHistoryChange({ kind: "reset" });
  filterInput.value = "";
  followFilter.value = false;
  range.value = 5;
  view.value = null;
});
afterEach(() => vi.useRealTimers());

describe("dashboard state", () => {
  it("builds from the current history on open and follows later upserts", () => {
    load([row(1), row(2, 429)]);
    const stop = startDashboard(() => now);
    expect(view.value?.stats.total).toBe(2);
    expect(view.value?.stats.count429).toBe(1);
    const before = history.value;
    history.value = applyUpserts(before, [row(3, 500)]);
    emitHistoryChange({ kind: "upserts", upserts: [row(3, 500)], evicted: [] });
    vi.advanceTimersByTime(TICK_MS);
    expect(view.value?.stats.total).toBe(3);
    expect(view.value?.stats.status5xx).toBe(1);
    emitHistoryChange({ kind: "upserts", upserts: [], evicted: [1] });
    vi.advanceTimersByTime(TICK_MS);
    expect(view.value?.stats.total).toBe(3);
    expect(view.value?.stats.window).toBe(2);
    stop();
  });

  it("publishes at most once per tick during a burst and stays quiet when idle", () => {
    const stop = startDashboard(() => now);
    let publishes = 0;
    const off = effect(() => {
      void view.value;
      publishes++;
    });
    publishes = 0;
    for (let i = 0; i < 150; i++) {
      emitHistoryChange({ kind: "upserts", upserts: [row(i + 1)], evicted: [] });
    }
    expect(publishes).toBe(0);
    vi.advanceTimersByTime(TICK_MS);
    expect(publishes).toBe(1);
    expect(view.value?.stats.total).toBe(150);
    // Same second, nothing new: no redraw.
    vi.advanceTimersByTime(TICK_MS * 2);
    expect(publishes).toBe(1);
    // A new second moves the rate window even without traffic.
    now += 1000;
    vi.advanceTimersByTime(TICK_MS);
    expect(publishes).toBe(2);
    off();
    stop();
  });

  it("Follow filter counts only what History shows, and the clear button resets it", () => {
    load([row(1), row(2, 404), row(3, 404)]);
    const stop = startDashboard(() => now);
    expect(view.value?.stats.total).toBe(3);
    filterInput.value = "status:404";
    followFilter.value = true;
    vi.advanceTimersByTime(TICK_MS);
    expect(view.value?.stats.total).toBe(2);
    followFilter.value = false;
    vi.advanceTimersByTime(TICK_MS);
    expect(view.value?.stats.total).toBe(3);
    stop();
  });

  it("keeps counting while closed, so totals survive switching tabs", () => {
    const stop = startDashboard(() => now);
    stop();
    emitHistoryChange({ kind: "upserts", upserts: [row(9)], evicted: [] });
    vi.advanceTimersByTime(TICK_MS * 4);
    expect(view.value?.stats.total).toBe(0);
    const again = startDashboard(() => now);
    expect(view.value?.stats.total).toBe(1);
    again();
  });

  it("eviction from History does not lower the counters", () => {
    load([row(1, 429), row(2)]);
    const stop = startDashboard(() => now);
    emitHistoryChange({ kind: "upserts", upserts: [row(3)], evicted: [1] });
    vi.advanceTimersByTime(TICK_MS);
    expect(view.value?.stats.total).toBe(3);
    expect(view.value?.stats.count429).toBe(1);
    expect(view.value?.stats.window).toBe(2);
    stop();
  });

  it("applyToHistory sets the query and opens History", () => {
    section.value = "Dashboard";
    applyToHistory("status:429");
    expect(filterInput.value).toBe("status:429");
    expect(section.value).toBe("History");
  });
});
