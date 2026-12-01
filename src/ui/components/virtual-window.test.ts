import { describe, expect, it } from "vitest";
import { isAtBottom, nextView, visibleRange } from "./virtual-window";

describe("visibleRange", () => {
  const base = { rowHeight: 24, overscan: 2 };
  it("covers the viewport plus overscan at the top", () => {
    expect(visibleRange({ ...base, scrollTop: 0, viewportHeight: 240, total: 1000 })).toEqual({
      start: 0,
      end: 12,
    });
  });
  it("shifts with scroll and clamps to total", () => {
    expect(visibleRange({ ...base, scrollTop: 2400, viewportHeight: 240, total: 1000 })).toEqual({
      start: 98,
      end: 112,
    });
    expect(visibleRange({ ...base, scrollTop: 960, viewportHeight: 240, total: 50 })).toEqual({
      start: 38,
      end: 50,
    });
  });
  it("handles empty and partial rows", () => {
    expect(visibleRange({ ...base, scrollTop: 0, viewportHeight: 240, total: 0 })).toEqual({
      start: 0,
      end: 0,
    });
    expect(visibleRange({ ...base, scrollTop: 12, viewportHeight: 25, total: 100 })).toEqual({
      start: 0,
      end: 4,
    });
  });
});

describe("isAtBottom", () => {
  it("is true within a small tolerance", () => {
    expect(isAtBottom(760, 240, 1000)).toBe(true);
    expect(isAtBottom(755, 240, 1000)).toBe(true);
    expect(isAtBottom(500, 240, 1000)).toBe(false);
  });
});

describe("nextView", () => {
  it("returns the same object when unchanged", () => {
    const prev = { scrollTop: 10, height: 200 };
    expect(nextView(prev, 10, 200)).toBe(prev);
    expect(nextView(prev, 11, 200)).toEqual({ scrollTop: 11, height: 200 });
  });
});
