/**
 * `unavailable` reasons of a response body the background can fetch again on request: it was
 * skipped when the response finished ("not loaded") or dropped to stay under the memory budget.
 */
const LAZY_BODY_REASONS: ReadonlySet<string> = new Set(["not loaded", "evicted"]);

export const isLazyBodyReason = (reason: string | undefined): boolean =>
  reason !== undefined && LAZY_BODY_REASONS.has(reason);
