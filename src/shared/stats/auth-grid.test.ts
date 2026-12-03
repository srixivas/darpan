import { describe, expect, it } from "vitest";
import { createAggregator } from "./aggregator";
import { authColumnsOf } from "./auth-grid";
import type { StatsEntry } from "./types";

const entry = (id: number, status: number | undefined, authn: boolean | null, state = "complete") =>
  ({
    id,
    startedAt: 1000,
    state,
    status,
    method: "GET",
    url: "https://example.com/",
    ...(authn === null ? {} : { auth: { state: authn ? "authn" : "unauthn", signals: [] } }),
  }) as StatsEntry;

describe("auth cross-tab", () => {
  it("maps rows to columns, with 401 and 403 also in 4xx", () => {
    expect(authColumnsOf({ cls: 2, code: "401" })).toEqual([2, 5]);
    expect(authColumnsOf({ cls: 2, code: "403" })).toEqual([2, 6]);
    expect(authColumnsOf({ cls: 2, code: "404" })).toEqual([2]);
    expect(authColumnsOf({ cls: 5, code: "" })).toEqual([]);
    expect(authColumnsOf({ cls: 4, code: "" })).toEqual([4]);
  });

  it("counts authn and unauthn by status and survives updates and eviction", () => {
    const a = createAggregator({ clock: () => 2000 });
    a.apply([entry(1, 200, true), entry(2, 200, false), entry(3, 401, false), entry(4, 403, true)]);
    a.apply([entry(5, undefined, true, "pending")]);
    let s = a.snapshot().auth;
    expect(s.totals).toEqual([3, 2]);
    expect(s.cells[0]).toEqual([1, 0, 1, 0, 0, 0, 1]);
    expect(s.cells[1]).toEqual([1, 0, 1, 0, 0, 1, 0]);
    a.apply([entry(5, 500, true)]);
    s = a.snapshot().auth;
    expect(s.totals).toEqual([3, 2]);
    expect(s.cells[0]?.[3]).toBe(1);
    a.remove([1, 2]);
    expect(a.snapshot().auth.totals).toEqual([3, 2]);
    a.reset();
    expect(a.snapshot().auth.totals).toEqual([0, 0]);
  });

  it("treats rows without a classification as unauthn", () => {
    const a = createAggregator({ clock: () => 2000 });
    a.apply([entry(1, 200, null)]);
    expect(a.snapshot().auth.totals).toEqual([0, 1]);
  });
});
