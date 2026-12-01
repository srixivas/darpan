import { describe, expect, it } from "vitest";
import type { HistorySummaryDto } from "../../shared/dto";
import { applySnapshot, applyUpserts, emptyStore } from "./history-store";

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
  it("snapshot arriving after newer upserts keeps them and wins for shared ids", () => {
    let s = applyUpserts(emptyStore(), [e(3, 200), e(5)]);
    s = applySnapshot(s, [e(1), e(2), e(3, 404)]);
    expect(s.ids).toEqual([1, 2, 3, 5]);
    expect(s.byId.get(3)?.status).toBe(404);
  });
  it("replace makes the snapshot authoritative", () => {
    const s = applyUpserts(emptyStore(), [e(1), e(2)]);
    expect(applySnapshot(s, [e(3)], { replace: true }).ids).toEqual([3]);
    expect(applySnapshot(s, [], { replace: true }).ids).toEqual([]);
  });
  it("does not mutate the previous store", () => {
    const a = applyUpserts(emptyStore(), [e(1)]);
    applyUpserts(a, [e(2)]);
    expect(a.ids).toEqual([1]);
  });
});
