import { describe, expect, it } from "vitest";
import { createRing } from "./ring";

type E = { id: number; v: number };
const e = (id: number): E => ({ id, v: id });

describe("ring", () => {
  it("evicts oldest first and keeps ids addressable after wrapping", () => {
    const ring = createRing<E>(3);
    const evicted: number[] = [];
    for (let i = 1; i <= 10; i++) for (const old of ring.push(e(i))) evicted.push(old.id);
    expect(evicted).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(ring.entries().map((x) => x.id)).toEqual([8, 9, 10]);
    expect(ring.get(7)).toBeUndefined();
    expect(ring.get(11)).toBeUndefined();
    expect(ring.get(9)?.v).toBe(9);
    expect(ring.update(10, (x) => ({ ...x, v: 99 }))?.v).toBe(99);
    expect(ring.update(7, (x) => x)).toBeUndefined();
    expect(ring.entries().map((x) => x.v)).toEqual([8, 9, 99]);
  });

  it("restarts cleanly after clear with later ids", () => {
    const ring = createRing<E>(2);
    ring.push(e(1));
    ring.push(e(2));
    ring.clear();
    expect(ring.entries()).toEqual([]);
    expect(ring.get(1)).toBeUndefined();
    ring.push(e(50));
    ring.push(e(51));
    expect(ring.push(e(52)).map((x) => x.id)).toEqual([50]);
    expect(ring.get(51)?.id).toBe(51);
  });

  it("caches the snapshot until the next change", () => {
    const ring = createRing<E>(3);
    ring.push(e(1));
    const a = ring.entries();
    expect(ring.entries()).toBe(a);
    ring.update(1, (x) => ({ ...x, v: 2 }));
    expect(ring.entries()).not.toBe(a);
  });

  it("pushes and evicts in constant time at capacity", () => {
    const ring = createRing<E>(5000);
    const t0 = performance.now();
    for (let i = 1; i <= 100_000; i++) ring.push(e(i));
    const ms = performance.now() - t0;
    expect(ring.get(100_000)?.id).toBe(100_000);
    expect(ring.get(95_000)).toBeUndefined();
    expect(ring.get(95_001)?.id).toBe(95_001);
    // A 5000-element splice per push would take seconds; generous bound for slow CI.
    expect(ms).toBeLessThan(500);
  });
});
