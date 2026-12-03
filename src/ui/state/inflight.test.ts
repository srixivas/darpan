import { describe, expect, it } from "vitest";
import { addInflight, removeInflight } from "./inflight";

describe("inflight sets", () => {
  it("adds ids and keeps the same set when all are present", () => {
    const base = new Set(["a"]);
    expect(addInflight(base, ["a"])).toBe(base);
    expect([...addInflight(base, ["a", "b"])].sort()).toEqual(["a", "b"]);
  });

  it("removes ids and keeps the same set when none were present", () => {
    const base = new Set(["a", "b"]);
    expect(removeInflight(base, ["x"])).toBe(base);
    expect([...removeInflight(base, ["a", "x"])]).toEqual(["b"]);
  });
});
