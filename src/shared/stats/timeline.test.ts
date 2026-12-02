import { describe, expect, it } from "vitest";
import { NO_SLOT, SKEW_MS, SLOTS, Timeline } from "./timeline";

const NOW = 1_700_000_000_000;

describe("Timeline", () => {
  it("is empty at first", () => {
    const t = new Timeline();
    expect(t.sum(NOW, 5)).toBe(0);
    expect(t.series(NOW, 5, 60).every((b) => b.counts.every((n) => n === 0))).toBe(true);
  });

  it("counts a burst of 150 requests in one second", () => {
    const t = new Timeline();
    const sec = t.secondOf(NOW, NOW);
    for (let i = 0; i < 150; i++) t.add(sec, 0, 1);
    expect(t.sum(NOW, 1)).toBe(150);
    const bins = t.series(NOW, 5, 60);
    expect(bins).toHaveLength(60);
    expect(bins[59]?.counts[0]).toBe(150);
  });

  it("rolls over: a second an hour later reuses the slot and the old count is gone", () => {
    const t = new Timeline();
    t.add(t.secondOf(NOW, NOW), 2, 1);
    const later = NOW + SLOTS * 1000;
    expect(t.sum(later, 5)).toBe(0);
    t.add(t.secondOf(later, later), 3, 1);
    expect(
      t.series(later, 60, 60).reduce((n, b) => n + b.counts.reduce((a, c) => a + c, 0), 0),
    ).toBe(1);
    // Taking out the recycled second's old request must not touch the new one.
    t.add(t.secondOf(NOW, later), 2, -1);
    expect(t.sum(later, 1)).toBe(1);
  });

  it("drops starts older than the ring and clamps future ones to now", () => {
    const t = new Timeline();
    expect(t.secondOf(NOW - SLOTS * 1000 - 5000, NOW)).toBe(NO_SLOT);
    expect(t.secondOf(NOW + SKEW_MS + 60_000, NOW)).toBe(Math.floor(NOW / 1000));
    expect(t.secondOf(NaN, NOW)).toBe(NO_SLOT);
  });

  it("ignores data stamped ahead of a clock that went backwards", () => {
    const t = new Timeline();
    t.add(Math.floor((NOW + 3000) / 1000), 0, 1);
    expect(t.sum(NOW, 5)).toBe(0);
  });

  it("never goes below zero and survives huge counts", () => {
    const t = new Timeline();
    const sec = t.secondOf(NOW, NOW);
    t.add(sec, 1, -1);
    expect(t.sum(NOW, 1)).toBe(0);
    for (let i = 0; i < 200_000; i++) t.add(sec, 1, 1);
    expect(t.sum(NOW, 1)).toBe(200_000);
  });
});
