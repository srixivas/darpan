import { computed, effect, signal } from "@preact/signals";
import { describe, expect, it } from "vitest";
import { stableArray } from "./stable-array";

describe("stableArray", () => {
  it("returns the previous array when the elements are identical", () => {
    const a = { n: 1 };
    const prev = [a];
    expect(stableArray(prev, [a])).toBe(prev);
  });

  it("returns the new array when length or any element differs", () => {
    const a = { n: 1 };
    const b = { n: 2 };
    expect(stableArray([a], [a, b])).toEqual([a, b]);
    expect(stableArray([a], [b])).toEqual([b]);
    expect(stableArray([], [])).toEqual([]);
  });

  it("keeps a computed signal from notifying when only rows past the window change", () => {
    const rows = signal(["a", "b", "c", "d"]);
    let prev: readonly string[] = [];
    const first2 = computed(() => (prev = stableArray(prev, rows.value.slice(0, 2))));
    let runs = 0;
    effect(() => {
      void first2.value;
      runs++;
    });
    rows.value = ["a", "b", "c", "d", "e"];
    expect(runs).toBe(1);
    rows.value = ["x", "b", "c"];
    expect(runs).toBe(2);
  });
});
