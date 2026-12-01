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
