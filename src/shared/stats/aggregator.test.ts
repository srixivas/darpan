import { describe, expect, it } from "vitest";
import { expectNearLinear } from "../../../test/support/scaling";
import { createAggregator } from "./aggregator";
import type { StatsEntry } from "./types";

const NOW = 1_700_000_000_000;
let clock = NOW;

const mk = (
  id: number,
  over: { [K in keyof StatsEntry]?: StatsEntry[K] | undefined } = {},
): StatsEntry =>
  ({
    id,
    startedAt: clock,
    state: "complete",
    status: 200,
    method: "GET",
    url: "https://example.com/a",
    mimeType: "application/json; charset=utf-8",
    durationMs: 20,
    ...over,
  }) as StatsEntry;

const fresh = () => {
  clock = NOW;
  return createAggregator({ clock: () => clock });
};

describe("aggregator", () => {
  it("is all zeros and nulls when empty", () => {
    const s = fresh().snapshot();
    expect(s.total).toBe(0);
    expect(s.rate).toBe(0);
    expect(s.errors).toBe(0);
    expect(s.count429).toBe(0);
    expect(s.last429At).toBeNull();
    expect(s.p50).toBeNull();
    expect(s.hosts).toEqual([]);
    expect(s.byClass).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("counts classes, 429, 5xx, errors and breakdowns", () => {
    const a = fresh();
    a.apply([
      mk(1),
      mk(2, { status: 301 }),
      mk(3, { status: 429, startedAt: NOW - 2000 }),
      mk(4, { status: 429, method: "post", url: "https://api.example.com:8443/x" }),
      mk(5, { status: 500, mimeType: undefined }),
      mk(6, { state: "failed", status: undefined }),
      mk(7, { state: "pending", status: undefined }),
    ]);
    const s = a.snapshot();
    expect(s.total).toBe(7);
    expect(s.byClass).toEqual([1, 1, 2, 1, 1, 1]);
    expect(s.count429).toBe(2);
    expect(s.last429At).toBe(NOW);
    expect(s.status5xx).toBe(1);
    expect(s.errors).toBe(4);
    expect(s.methods).toEqual([
      { key: "GET", count: 6 },
      { key: "POST", count: 1 },
    ]);
    expect(s.hosts[0]).toEqual({ key: "example.com", count: 6 });
    expect(s.hosts[1]).toEqual({ key: "api.example.com:8443", count: 1 });
    expect(s.codes.find((c) => c.key === "429")?.count).toBe(2);
    expect(s.mimes[0]).toEqual({ key: "application/json", count: 6 });
  });

  it("moves an entry between classes when it settles, without double counting", () => {
    const a = fresh();
    a.apply([mk(1, { state: "pending", status: undefined })]);
    expect(a.snapshot().byClass[5]).toBe(1);
    a.apply([mk(1, { status: 503 })]);
    a.apply([mk(1, { status: 503 })]);
    const s = a.snapshot();
    expect(s.total).toBe(1);
    expect(s.byClass).toEqual([0, 0, 0, 1, 0, 0]);
    expect(s.codes).toEqual([{ key: "503", count: 1 }]);
    expect(a.series(5).reduce((n, b) => n + (b.counts[3] as number), 0)).toBe(1);
  });

  it("eviction shrinks the breakdowns but never lowers the session counters", () => {
    const a = fresh();
    a.apply([mk(1, { status: 429 }), mk(2, { status: 404 }), mk(3, { status: 500 })]);
    a.remove([1, 2, 99]);
    const s = a.snapshot();
    expect(s.total).toBe(3);
    expect(s.window).toBe(1);
    expect(s.count429).toBe(1);
    expect(s.last429At).toBe(NOW);
    expect(s.errors).toBe(3);
    expect(s.hosts).toEqual([{ key: "example.com", count: 1 }]);
    expect(a.series(5).reduce((n, b) => n + b.counts.reduce((x, y) => x + y, 0), 0)).toBe(3);
  });

  it("keeps a true 60 minute series and totals beyond 5000 rows", () => {
    const a = fresh();
    for (let m = 0; m < 50; m++) {
      clock = NOW + m * 60_000;
      const batch = Array.from({ length: 200 }, (_, i) => mk(m * 200 + i + 1));
      a.apply(batch);
      // The 5000-row History ring would hold only the newest rows.
      if (m * 200 + 200 > 5000)
        a.remove(Array.from({ length: 200 }, (_, i) => (m - 25) * 200 + i + 1));
    }
    const s = a.snapshot();
    expect(s.total).toBe(10_000);
    expect(s.window).toBeLessThanOrEqual(5000);
    expect(a.series(60).reduce((n, b) => n + (b.counts[0] as number), 0)).toBe(10_000);
  });

  it("handles a burst of 5000 entries and big batches quickly", () => {
    expectNearLinear((n) => {
      fresh().apply(Array.from({ length: n }, (_, i) => mk(i, { durationMs: i % 300 })));
    }, 1250);
    const a = fresh();
    a.apply(Array.from({ length: 5000 }, (_, i) => mk(i, { durationMs: i % 300 })));
    const s = a.snapshot();
    expect(s.total).toBe(5000);
    expect(s.rate).toBe(1000);
    expect(s.p95).toBeGreaterThan(s.p50 as number);
  });

  it("rolls requests out of the rate and into older bins as time passes", () => {
    const a = fresh();
    a.apply([mk(1), mk(2)]);
    expect(a.snapshot().rate).toBe(0.4);
    clock += 60_000;
    expect(a.snapshot().rate).toBe(0);
    expect(a.snapshot().total).toBe(2);
    const bins = a.series(5);
    expect(bins.reduce((n, b) => n + (b.counts[0] as number), 0)).toBe(2);
    clock += 6 * 60_000;
    expect(a.series(5).reduce((n, b) => n + (b.counts[0] as number), 0)).toBe(0);
    expect(a.series(15).reduce((n, b) => n + (b.counts[0] as number), 0)).toBe(2);
  });

  it("copes with a start time ahead of the clock and with one that is ancient", () => {
    const a = fresh();
    a.apply([mk(1, { startedAt: NOW + 3_600_000 }), mk(2, { startedAt: NOW - 86_400_000 })]);
    const s = a.snapshot();
    expect(s.total).toBe(2);
    expect(s.rate).toBe(0.2);
    expect(a.series(60).reduce((n, b) => n + (b.counts[0] as number), 0)).toBe(1);
  });

  it("keeps huge counts exact", () => {
    const a = fresh();
    const batch = Array.from({ length: 1000 }, (_, i) => mk(i));
    for (let r = 0; r < 100; r++) {
      a.apply(batch.map((e) => ({ ...e, id: e.id + r * 1000 })));
    }
    expect(a.snapshot().total).toBe(100_000);
    expect(a.snapshot().hosts[0]?.count).toBe(100_000);
  });

  it("limits breakdowns to the top N, busiest first, ties by name", () => {
    const a = fresh();
    a.apply(Array.from({ length: 30 }, (_, i) => mk(i, { url: `https://h${i % 15}.test/` })));
    const s = a.snapshot(5);
    expect(s.hosts).toHaveLength(5);
    expect(s.hosts.map((h) => h.key)).toEqual([
      "h0.test",
      "h1.test",
      "h10.test",
      "h11.test",
      "h12.test",
    ]);
  });

  it("honours a predicate on entry and after a rebuild", () => {
    const a = fresh();
    const rows = [mk(1), mk(2, { status: 404 }), mk(3, { status: 404 })];
    a.rebuild(rows, (e) => e.status === 404);
    expect(a.snapshot().total).toBe(2);
    a.apply([mk(4), mk(5, { status: 404 })]);
    expect(a.snapshot().total).toBe(3);
    // An entry that stops matching leaves the totals.
    a.apply([mk(2, { status: 200 })]);
    expect(a.snapshot().total).toBe(2);
    expect(a.snapshot().window).toBe(2);
    a.rebuild(rows, null);
    expect(a.snapshot().total).toBe(3);
  });

  it("tolerates odd urls", () => {
    const a = fresh();
    a.apply([mk(1, { url: "data:text/plain,hi" }), mk(2, { url: "https://u:p@Host.Test/x" })]);
    const s = a.snapshot();
    expect(s.hosts.map((h) => h.key).sort()).toEqual(["", "host.test"]);
  });

  it("reset clears everything", () => {
    const a = fresh();
    a.apply([mk(1, { status: 429 })]);
    a.reset();
    const s = a.snapshot();
    expect(s.total).toBe(0);
    expect(s.last429At).toBeNull();
  });
});
