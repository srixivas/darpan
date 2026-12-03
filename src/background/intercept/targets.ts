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

/** Stable key of the sessions that need Fetch; a change while enabling means a child was missed. */
export const targetsKey = (sessions: Array<{ target: CdpTarget; type: string }>): string =>
  fetchTargets(sessions).map(idOf).sort().join(",");

/**
 * The first rejected send to a target that is still attached, or undefined. A target that went
 * away while the send ran has nothing left to enforce, so its failure does not count.
 */
export function liveFailure(
  targets: CdpTarget[],
  results: PromiseSettledResult<unknown>[],
  live: Array<{ target: CdpTarget; type: string }>,
): { reason: unknown } | undefined {
  const alive = new Set(fetchTargets(live).map(idOf));
  for (const [i, r] of results.entries()) {
    const target = targets[i];
    if (r.status === "rejected" && target && alive.has(idOf(target))) return { reason: r.reason };
  }
  return undefined;
}
