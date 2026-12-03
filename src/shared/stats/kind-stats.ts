import { GQL_OPS } from "../filter/query-terms";
import type { GqlOp } from "../filter/query-types";
import { KIND_KEYS, type KindKey, type KindSummary } from "../kind";
import type { Counted } from "./types";

export { GQL_OPS };

export type KindStats = {
  /** Requests per kind this session; a row counts under its request and its response kind. */
  byKind: Counted[];
  /** GraphQL requests per operation type, in `GQL_OPS` order. */
  gql: readonly number[];
  /** Rows whose declared type disagrees with what the body looks like. */
  mismatch: number;
};

/** What one row adds to the kind counters. */
export type KindContribution = {
  kinds: KindKey[];
  /** Index into `GQL_OPS`, or -1. */
  gql: number;
  mismatch: boolean;
};

export function kindContribution(k: KindSummary | undefined): KindContribution {
  if (k === undefined) return { kinds: [], gql: -1, mismatch: false };
  const kinds = new Set<KindKey>([k.req]);
  if (k.res !== undefined) kinds.add(k.res);
  kinds.delete("none");
  return {
    kinds: [...kinds],
    gql: k.gql === undefined ? -1 : GQL_OPS.indexOf(k.gql.op as GqlOp),
    mismatch: k.mismatch !== undefined,
  };
}

/** Session counters for kinds; add and take back are symmetric so a row update swaps cleanly. */
export class KindCounter {
  private readonly kinds = new Map<KindKey, number>();
  private readonly gql = GQL_OPS.map(() => 0);
  private mismatch = 0;

  add(c: KindContribution, by: 1 | -1): void {
    for (const k of c.kinds) {
      const next = (this.kinds.get(k) ?? 0) + by;
      if (next <= 0) this.kinds.delete(k);
      else this.kinds.set(k, next);
    }
    if (c.gql >= 0) this.gql[c.gql] = (this.gql[c.gql] as number) + by;
    if (c.mismatch) this.mismatch += by;
  }

  clear(): void {
    this.kinds.clear();
    this.gql.fill(0);
    this.mismatch = 0;
  }

  snapshot(): KindStats {
    const order = (k: string): number => KIND_KEYS.indexOf(k as KindKey);
    const byKind = [...this.kinds]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count || order(a.key) - order(b.key));
    return { byKind, gql: this.gql.slice(), mismatch: this.mismatch };
  }
}

export type KindFacet =
  { kind: "kind"; key: KindKey } | { kind: "op"; op: GqlOp } | { kind: "mismatch" };

/** The History filter that selects a Kinds card segment. */
export function kindFacetQuery(f: KindFacet): string {
  switch (f.kind) {
    case "kind":
      return `kind:${f.key}`;
    case "op":
      return `kind:graphql op:${f.op}`;
    case "mismatch":
      return "has:mismatch";
  }
}
