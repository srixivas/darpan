import type { Cdp, CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { mapLanes } from "./bounded";
import { fulfilTaken } from "./response-edit";
import type { ForwardResult, PausedItem, Stage } from "./types";

export type Outcome = { ok: boolean; warnings: string[]; error?: string };

const HELD = "(request may still be held)";

export const notPaused = (id: string): ForwardResult => ({
  id,
  ok: false,
  warnings: [],
  error: "not paused",
});

/**
 * Releases a pause unmodified. At the response stage Fetch.continueResponse is the documented
 * call; continueRequest also releases a response pause (P1 Probe 5), so it is the fallback for a
 * Chrome that lacks continueResponse and for network-error pauses.
 */
export function continueAt(
  cdp: Pick<Cdp, "send">,
  target: CdpTarget,
  requestId: string,
  stage: Stage,
): Promise<unknown> {
  const plain = (): Promise<unknown> => cdp.send(target, "Fetch.continueRequest", { requestId });
  if (stage === "request") return plain();
  return cdp.send(target, "Fetch.continueResponse", { requestId }).catch(plain);
}

/** Ends a pause that no continue can release any more (P3b Q7): fails the request. */
export const terminate = (
  cdp: Pick<Cdp, "send">,
  target: CdpTarget,
  requestId: string,
): Promise<unknown> =>
  cdp.send(target, "Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });

/**
 * The unmodified release for an item: continue, or fail when it must be terminated. A taken body
 * stream can't be continued (Chrome rejects it), so that body is fulfilled as it was read.
 */
export function plainRelease(cdp: Pick<Cdp, "send">, item: PausedItem): Promise<unknown> {
  const end = (): Promise<unknown> => terminate(cdp, item.target, item.fetchRequestId);
  if (item.mustTerminate) return end();
  if (item.streamTaken) {
    const params = fulfilTaken(item);
    return params ? cdp.send(item.target, "Fetch.fulfillRequest", params) : end();
  }
  return continueAt(cdp, item.target, item.fetchRequestId, item.stage);
}

/**
 * Sends `first` (or the plain release when null). If it fails, falls back to a plain continue so
 * nothing stays paused; when that fails too, both errors are reported.
 */
export async function releaseItem(
  cdp: Pick<Cdp, "send">,
  item: PausedItem,
  first: (() => Promise<unknown>) | null,
  warnings: string[],
): Promise<Outcome> {
  const plain = (): Promise<unknown> => plainRelease(cdp, item);
  try {
    await (first ?? plain)();
    return { ok: true, warnings };
  } catch (err) {
    if (!first)
      return { ok: false, warnings, error: `continue failed: ${errorMessage(err)} ${HELD}` };
    try {
      await plain();
      return { ok: false, warnings, error: errorMessage(err) };
    } catch (err2) {
      const both = `${errorMessage(err)}; fallback continue failed: ${errorMessage(err2)} ${HELD}`;
      return { ok: false, warnings, error: both };
    }
  }
}

/** Most releases in flight at once, so 500 queued items don't become 500 simultaneous CDP calls. */
export const RELEASE_CONCURRENCY = 16;

/** Runs `fn` for every id, a bounded number at a time per lane (session); one result per id, in order, never rejects. */
export async function eachId(
  ids: string[],
  fn: (id: string) => Promise<ForwardResult>,
  laneOf: (id: string) => string = () => "",
): Promise<ForwardResult[]> {
  const settled = await mapLanes(ids, laneOf, RELEASE_CONCURRENCY, fn);
  return settled.map((s, i): ForwardResult =>
    s.status === "fulfilled"
      ? s.value
      : { id: ids[i] ?? "", ok: false, warnings: [], error: errorMessage(s.reason) },
  );
}
