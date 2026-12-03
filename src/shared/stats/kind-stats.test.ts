import { describe, expect, it } from "vitest";
import type { KindSummary } from "../kind";
import { createAggregator } from "./aggregator";
import { kindFacetQuery } from "./kind-stats";
import { compile, type FilterEntry } from "../filter/query";
import type { StatsEntry } from "./types";

const entry = (id: number, kind: KindSummary | null, state = "complete") =>
  ({
    id,
    startedAt: 1000,
    state,
    status: 200,
    method: "POST",
    url: "https://example.com/",
    ...(kind === null ? {} : { kind }),
  }) as StatsEntry;

const mutation: KindSummary = { req: "graphql", res: "graphql", gql: { op: "mutation" } };
const query: KindSummary = { req: "graphql", res: "json", gql: { op: "query" } };
const mislabeled: KindSummary = {
  req: "none",
  res: "html",
  mismatch: { side: "response", declared: "text/html", looks: "json" },
};

describe("kind stats", () => {
  it("counts each kind once per row, GraphQL operations and mismatches", () => {
    const a = createAggregator({ clock: () => 2000 });
    a.apply([entry(1, mutation), entry(2, query), entry(3, mislabeled), entry(4, null)]);
    const k = a.snapshot().kinds;
    expect(k.reqKinds).toEqual([{ key: "graphql", count: 2 }]);
    expect(k.resKinds).toEqual([
      { key: "graphql", count: 1 },
      { key: "json", count: 1 },
      { key: "html", count: 1 },
    ]);
    expect(k.gql).toEqual([1, 1, 0, 0]);
    expect(k.mismatch).toBe(1);
  });

  it("counts GraphQL requests with an unknown operation so the parts sum to the total", () => {
    const a = createAggregator({ clock: () => 2000 });
    a.apply([entry(1, mutation), entry(2, { req: "graphql", gql: { op: "unknown" } })]);
    const k = a.snapshot().kinds;
    expect(k.gql).toEqual([0, 1, 0, 1]);
    expect(k.reqKinds).toEqual([{ key: "graphql", count: 2 }]);
  });

  it("swaps a row's contribution on update and keeps totals after eviction", () => {
    const a = createAggregator({ clock: () => 2000 });
    a.apply([entry(1, { req: "graphql", gql: { op: "query" } }, "pending")]);
    a.apply([entry(1, mutation)]);
    expect(a.snapshot().kinds.gql).toEqual([0, 1, 0, 0]);
    a.remove([1]);
    expect(a.snapshot().kinds.gql).toEqual([0, 1, 0, 0]);
    a.reset();
    expect(a.snapshot().kinds).toEqual({
      reqKinds: [],
      resKinds: [],
      gql: [0, 0, 0, 0],
      mismatch: 0,
    });
  });
});

describe("kindFacetQuery", () => {
  const flags = {
    preflight: false,
    fromCache: false,
    redirected: false,
    requestBodyIncomplete: false,
  };
  const row = (kind: KindSummary): FilterEntry =>
    ({
      method: "POST",
      url: "https://example.com/",
      state: "complete",
      flags,
      kind,
    }) as FilterEntry;
  const matches = (q: string, e: FilterEntry): boolean => {
    const r = compile(q);
    return r.ok && r.matches(e);
  };

  it("builds queries the filter accepts that select the segment", () => {
    expect(kindFacetQuery({ kind: "kind", key: "graphql" })).toBe("kind:graphql");
    expect(kindFacetQuery({ kind: "op", op: "mutation" })).toBe("kind:graphql op:mutation");
    expect(kindFacetQuery({ kind: "mismatch" })).toBe("has:mismatch");
    expect(kindFacetQuery({ kind: "op", op: "unknown" })).toBe(
      "kind:graphql -op:query -op:mutation -op:subscription",
    );
    expect(matches(kindFacetQuery({ kind: "op", op: "mutation" }), row(mutation))).toBe(true);
    expect(matches(kindFacetQuery({ kind: "op", op: "mutation" }), row(query))).toBe(false);
    expect(matches(kindFacetQuery({ kind: "mismatch" }), row(mislabeled))).toBe(true);
  });
});
