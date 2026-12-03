import { GQL_OPS } from "../filter/query-terms";
import type { GqlOp } from "../filter/query-types";
import { KIND_KEYS, type KindKey, type KindSummary } from "../kind";
import type { Counted } from "./types";

export { GQL_OPS };

/** GraphQL buckets: the three operation types, then requests whose type could not be told. */
export const GQL_BUCKETS = [...GQL_OPS, "unknown"] as const;

export type KindStats = {
  /** Requests per request kind this session. */
  reqKinds: Counted[];
  /** Responses per response kind this session. */
  resKinds: Counted[];
  /** GraphQL requests per bucket, in `GQL_BUCKETS` order; the parts sum to the GraphQL total. */
  gql: readonly number[];
  /** Rows whose declared type disagrees with what the body looks like. */
  mismatch: number;
};

/** What one row adds to the kind counters. */
export type KindContribution = {
  req: KindKey | null;
  res: KindKey | null;
  /** Index into `GQL_BUCKETS`, or -1 when the request is not GraphQL. */
  gql: number;
  mismatch: boolean;
};

export function kindContribution(k: KindSummary | undefined): KindContribution {
  if (k === undefined) return { req: null, res: null, gql: -1, mismatch: false };
  const op = k.gql === undefined ? -1 : GQL_OPS.indexOf(k.gql.op as GqlOp);
  return {
    req: k.req === "none" ? null : k.req,
    res: k.res === undefined || k.res === "none" ? null : k.res,
    gql: k.req !== "graphql" ? -1 : op < 0 ? GQL_OPS.length : op,
    mismatch: k.mismatch !== undefined,
  };
}

function bump(map: Map<KindKey, number>, key: KindKey | null, by: 1 | -1): void {
  if (key === null) return;
  const next = (map.get(key) ?? 0) + by;
  if (next <= 0) map.delete(key);
  else map.set(key, next);
}

function sorted(map: ReadonlyMap<KindKey, number>): Counted[] {
  const order = (k: string): number => KIND_KEYS.indexOf(k as KindKey);
  return [...map]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || order(a.key) - order(b.key));
}

/** Session counters for kinds; add and take back are symmetric so a row update swaps cleanly. */
export class KindCounter {
  private readonly req = new Map<KindKey, number>();
  private readonly res = new Map<KindKey, number>();
  private readonly gql = GQL_BUCKETS.map(() => 0);
  private mismatch = 0;

  add(c: KindContribution, by: 1 | -1): void {
    bump(this.req, c.req, by);
    bump(this.res, c.res, by);
    if (c.gql >= 0) this.gql[c.gql] = (this.gql[c.gql] as number) + by;
    if (c.mismatch) this.mismatch += by;
  }

  clear(): void {
    this.req.clear();
    this.res.clear();
    this.gql.fill(0);
    this.mismatch = 0;
  }

  snapshot(): KindStats {
    return {
      reqKinds: sorted(this.req),
      resKinds: sorted(this.res),
      gql: this.gql.slice(),
      mismatch: this.mismatch,
    };
  }
}

export type KindFacet =
  { kind: "kind"; key: KindKey } | { kind: "op"; op: GqlOp | "unknown" } | { kind: "mismatch" };

/** The History filter that selects a Kinds card segment. */
export function kindFacetQuery(f: KindFacet): string {
  switch (f.kind) {
    case "kind":
      return `kind:${f.key}`;
    case "op":
      return f.op === "unknown"
        ? `kind:graphql ${GQL_OPS.map((o) => `-op:${o}`).join(" ")}`
        : `kind:graphql op:${f.op}`;
    case "mismatch":
      return "has:mismatch";
  }
}
