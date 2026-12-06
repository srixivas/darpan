/**
 * `unavailable` reasons of a response body the background can fetch again on request: it was
 * skipped when the response finished ("not loaded") or dropped to stay under the memory budget.
 */
const LAZY_BODY_REASONS: ReadonlySet<string> = new Set(["not loaded", "evicted"]);

export const isLazyBodyReason = (reason: string | undefined): boolean =>
  reason !== undefined && LAZY_BODY_REASONS.has(reason);

/** A compressed body whose decoded size never arrived (no Network.dataReceived), so it was not fetched. */
export const SIZE_UNKNOWN_REASON = "compressed body size unknown";

/**
 * The most a "Load anyway" may keep per body. Past it the body stays unloaded: Chrome hands
 * getResponseBody the whole decoded body at once, so this is the bound on what one click can cost.
 * It stays well under the retained-bodies budget, which would evict a body larger than itself.
 */
export const HARD_MAX_BODY_BYTES = 32 * 1024 * 1024;

export const tooLargeReason = (decodedBytes: number): string => `too large (${decodedBytes} bytes)`;

export type OnDemandBody =
  { kind: "unknown" } | { kind: "large"; bytes: number; loadable: boolean };

/**
 * A body that is not fetched on its own but only when the user asks: one of unknown decoded size,
 * or one over the per-entry cap whose real decoded size is known. Undefined for everything else.
 */
export function onDemandBody(reason: string | undefined): OnDemandBody | undefined {
  if (reason === SIZE_UNKNOWN_REASON) return { kind: "unknown" };
  const bytes = /^too large \((\d+) bytes\)$/.exec(reason ?? "")?.[1];
  if (bytes === undefined) return undefined;
  const n = Number(bytes);
  return { kind: "large", bytes: n, loadable: n <= HARD_MAX_BODY_BYTES };
}
