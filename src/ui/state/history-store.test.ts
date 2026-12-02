import { describe, expect, it } from "vitest";
import type { HistorySummaryDto } from "../../shared/dto";
import { MAX_ENTRIES, applySnapshot, applyUpserts, emptyStore, evictedIds } from "./history-store";

const e = (id: number, status?: number): HistorySummaryDto => ({
  id,
  requestId: `r${id}`,
  contextType: "page",
  resourceType: "XHR",
  startedAt: id,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  method: "GET",
  url: "https://example.com/",
  ...(status === undefined ? {} : { status }),
});

describe("history store", () => {
  it("upserts are idempotent and keep id order", () => {
    let s = applyUpserts(emptyStore(), [e(2), e(1), e(3)]);
    s = applyUpserts(s, [e(2, 200)]);
    expect(s.ids).toEqual([1, 2, 3]);
    expect(s.byId.get(2)?.status).toBe(200);
  });
  it("snapshot builds a fresh store", () => {
    expect(applySnapshot([e(3), e(1)]).ids).toEqual([1, 3]);
    expect(applySnapshot([]).ids).toEqual([]);
  });
  it("caps the store, dropping the oldest ids", () => {
    const many = Array.from({ length: MAX_ENTRIES + 3 }, (_, i) => e(i + 1));
    const s = applyUpserts(emptyStore(), many);
    expect(s.ids).toHaveLength(MAX_ENTRIES);
    expect(s.ids[0]).toBe(4);
    expect(s.byId.has(1)).toBe(false);
    expect(s.byId.size).toBe(MAX_ENTRIES);
  });
  it("does not mutate the previous store", () => {
    const a = applyUpserts(emptyStore(), [e(1)]);
    applyUpserts(a, [e(2)]);
    expect(a.ids).toEqual([1]);
  });

  it("reports the ids a ring overflow evicted", () => {
    const before = applySnapshot(Array.from({ length: MAX_ENTRIES }, (_, i) => e(i + 1)));
    const after = applyUpserts(before, [e(MAX_ENTRIES + 1), e(MAX_ENTRIES + 2)]);
    expect(evictedIds(before, after)).toEqual([1, 2]);
    expect(evictedIds(before, before)).toEqual([]);
    expect(evictedIds(before, emptyStore())).toHaveLength(MAX_ENTRIES);
  });
});
