import { describe, expect, it } from "vitest";
import { QUEUE_ROW_HEIGHT as H, queueWindow, revealOffset } from "./queue-window";

describe("queueWindow", () => {
  it("renders only the visible rows plus overscan out of 500", () => {
    const { start, end } = queueWindow(500, 0, 10 * H);
    expect(start).toBe(0);
    expect(end).toBeLessThan(25);
  });

  it("follows the scroll position", () => {
    const { start, end } = queueWindow(500, 100 * H, 10 * H);
    expect(start).toBeLessThanOrEqual(100);
    expect(end).toBeGreaterThanOrEqual(110);
    expect(end - start).toBeLessThan(25);
  });

  it("clamps at the end and for an empty or shrunk list", () => {
    expect(queueWindow(0, 0, 400)).toEqual({ start: 0, end: 0 });
    expect(queueWindow(5, 900 * H, 400)).toEqual({ start: 5, end: 5 });
    expect(queueWindow(500, 495 * H, 10 * H).end).toBe(500);
  });
});

describe("revealOffset", () => {
  it("leaves the scroll alone for a row already in view", () => {
    expect(revealOffset(3, 0, 10 * H)).toBe(0);
  });
  it("scrolls up to a row above the view and down to one below it", () => {
    expect(revealOffset(2, 50 * H, 10 * H)).toBe(2 * H);
    expect(revealOffset(30, 0, 10 * H)).toBe(31 * H - 10 * H);
  });
  it("ignores a missing selection", () => {
    expect(revealOffset(-1, 123, 400)).toBe(123);
  });
});
