import { patternsFor, type FetchPattern, type Scope } from "../../shared/filter/scope";
import type { CdpTarget } from "../session/cdp";

// The root session already covers dedicated workers (P1 findings); enabling them too is redundant.
export const CHILD_FETCH_TYPES: ReadonlySet<string> = new Set(["iframe", "service_worker"]);

/** Sessions that need Fetch.enable/disable: the root plus iframe and service-worker children. */
export function fetchTargets(sessions: Array<{ target: CdpTarget; type: string }>): CdpTarget[] {
  return sessions
    .filter((s) => !s.target.sessionId || CHILD_FETCH_TYPES.has(s.type))
    .map((s) => s.target);
}

export function sameTab(a: CdpTarget, b: CdpTarget): boolean {
  return "tabId" in a && "tabId" in b && a.tabId === b.tabId;
}

/** Fetch patterns for the enabled stages; empty means Fetch should be disabled. */
export const fetchPatterns = (
  scope: Scope,
  requests: boolean,
  responses: boolean,
): FetchPattern[] => [
  ...(requests ? patternsFor(scope, "Request") : []),
  ...(responses ? patternsFor(scope, "Response") : []),
];

const idOf = (t: CdpTarget): string => t.sessionId ?? "root";

/** Ids of the sessions that need Fetch, sorted; a change while enabling means a child was missed. */
export const targetIds = (sessions: Array<{ target: CdpTarget; type: string }>): string[] =>
  fetchTargets(sessions).map(idOf).sort();

export type EnableOutcome = {
  /** The root session rejected: nothing can be enforced. */
  rootFailure?: { reason: unknown };
  /** Children that rejected and are still attached: the page is only partly covered. */
  uncovered: Array<{ id: string; type: string; reason: unknown }>;
};

/**
 * Sorts the results of one Fetch.enable round. The root is mandatory; a child is best effort, and
 * one that went away while the send ran has nothing left to enforce, so it is not counted.
 */
export function enableOutcome(
  targets: CdpTarget[],
  results: PromiseSettledResult<unknown>[],
  live: Array<{ target: CdpTarget; type: string }>,
): EnableOutcome {
  const typeOf = new Map(live.map((s) => [idOf(s.target), s.type]));
  const out: EnableOutcome = { uncovered: [] };
  for (const [i, r] of results.entries()) {
    const target = targets[i];
    if (r.status !== "rejected" || !target) continue;
    if (!target.sessionId) out.rootFailure = { reason: r.reason };
    else if (typeOf.has(idOf(target))) {
      out.uncovered.push({
        id: idOf(target),
        type: typeOf.get(idOf(target)) ?? "",
        reason: r.reason,
      });
    }
  }
  return out;
}
