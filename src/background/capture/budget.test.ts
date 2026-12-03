import { describe, expect, it } from "vitest";
import { createBodyBudget } from "./budget";

describe("body budget", () => {
  it("evicts oldest-first until the total fits", () => {
    const b = createBodyBudget(100);
    b.set(1, 40);
    b.set(2, 40);
    b.set(3, 40);
    expect(b.evict()).toEqual([1]);
    expect(b.total).toBe(80);
    expect(b.evict()).toEqual([]);
  });

  it("re-setting an entry replaces its bytes and keeps its position", () => {
    const b = createBodyBudget(100);
    b.set(1, 10);
    b.set(2, 50);
    b.set(1, 70);
    expect(b.total).toBe(120);
    expect(b.evict()).toEqual([1]);
    expect(b.size).toBe(1);
  });

  it("zero bytes stops tracking", () => {
    const b = createBodyBudget(10);
    b.set(1, 5);
    b.set(1, 0);
    expect(b.total).toBe(0);
    expect(b.size).toBe(0);
  });

  it("evicts a single entry larger than the budget", () => {
    const b = createBodyBudget(10);
    b.set(1, 50);
    expect(b.evict()).toEqual([1]);
    expect(b.total).toBe(0);
  });

  it("clear resets", () => {
    const b = createBodyBudget(10);
    b.set(1, 50);
    b.clear();
    expect([b.total, b.size]).toEqual([0, 0]);
  });
});
