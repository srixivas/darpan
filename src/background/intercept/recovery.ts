import type { Cdp, CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { mapLanes } from "./bounded";
import { continueAt, RELEASE_CONCURRENCY, terminate } from "./release";
import type { PausedRecord } from "./types";

export type RecoveryResult = {
  released: number;
  failed: Array<{ fetchRequestId: string; error: string }>;
};

// Chrome's answer for a pause it no longer holds (already released, or its page went away).
const GONE = /invalid interception ?id/i;

const targetOf = (tabId: number, sessionId?: string): CdpTarget =>
  sessionId === undefined ? { tabId } : { tabId, sessionId };

/**
 * Releases pauses left by a previous service-worker lifetime: Chrome keeps them paused and does
 * not redeliver their events (P1 Probe 6). Persisted ids are continued one by one; then, because a
 * pause queued just before the worker died may never have been persisted, Fetch.disable is sent to
 * the root and every persisted session, which releases everything paused there (Probe 6), except a
 * pause with a stuck body read (P3b Q7): those are persisted with `terminate` and failed instead.
 */
export async function releasePersisted(deps: {
  cdp: Pick<Cdp, "send">;
  records: readonly PausedRecord[];
  tabId: number;
  disable?: (targets: CdpTarget[]) => Promise<void>;
}): Promise<RecoveryResult> {
  const { cdp, tabId } = deps;
  const mine = deps.records.filter((r) => r.tabId === tabId);
  const outcomes = await mapLanes(
    mine,
    (r) => r.sessionId ?? "",
    RELEASE_CONCURRENCY,
    (r) =>
      r.terminate
        ? terminate(cdp, targetOf(tabId, r.sessionId), r.fetchRequestId)
        : continueAt(cdp, targetOf(tabId, r.sessionId), r.fetchRequestId, r.stage ?? "request"),
  );
  const result: RecoveryResult = { released: 0, failed: [] };
  outcomes.forEach((o, i) => {
    const rec = mine[i];
    if (!rec) return;
    if (o.status === "fulfilled") result.released++;
    else if (!GONE.test(errorMessage(o.reason))) {
      result.failed.push({ fetchRequestId: rec.fetchRequestId, error: errorMessage(o.reason) });
    }
  });
  const sessions = new Set(mine.flatMap((r) => (r.sessionId === undefined ? [] : [r.sessionId])));
  const targets = [targetOf(tabId), ...[...sessions].map((s) => targetOf(tabId, s))];
  if (deps.disable) {
    await deps.disable(targets).catch(() => undefined);
  } else {
    await Promise.allSettled(
      targets.map((t) => Promise.resolve().then(() => cdp.send(t, "Fetch.disable"))),
    );
  }
  return result;
}
