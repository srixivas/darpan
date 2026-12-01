import { describe, expect, it } from "vitest";
import type { HistorySummaryDto } from "../../shared/dto";
import { lastEntries } from "./recent";

const mk = (id: number) => ({ id }) as HistorySummaryDto;
const store = (n: number) => {
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  return { ids, byId: new Map(ids.map((id) => [id, mk(id)])) };
};

describe("lastEntries", () => {
  it("is empty for an empty store", () => expect(lastEntries([], new Map())).toEqual([]));
  it("returns newest first", () => {
    const s = store(3);
    expect(lastEntries(s.ids, s.byId).map((e) => e.id)).toEqual([3, 2, 1]);
  });
  it("caps at 20", () => {
    const s = store(50);
    const got = lastEntries(s.ids, s.byId).map((e) => e.id);
    expect(got).toHaveLength(20);
    expect(got[0]).toBe(50);
  });
  it("skips ids missing from the map", () => {
    const s = store(3);
    s.byId.delete(3);
    expect(lastEntries(s.ids, s.byId).map((e) => e.id)).toEqual([2, 1]);
  });
});
