import type { Cdp, CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import type { PausedRecord, PausedStore } from "./types";

export type RecoveryResult = {
  released: number;
  failed: Array<{ fetchRequestId: string; error: string }>;
};

// Chrome's answer for a pause it no longer holds (already released, or its page went away).
const GONE = /invalid interception ?id/i;

const targetOf = (r: PausedRecord): CdpTarget =>
  r.sessionId === undefined ? { tabId: r.tabId } : { tabId: r.tabId, sessionId: r.sessionId };

/**
 * Releases pauses persisted by a previous service-worker lifetime: Chrome keeps them paused and
 * does not redeliver their events (P1 Probe 6). Must run before interception is re-enabled, since
 * the engine overwrites the store on its first queue change. `tabId` is the restored session's tab
 * (null when none was restored: the debugger, and with it every pause, is gone).
 */
export async function recoverPaused(deps: {
  cdp: Pick<Cdp, "send">;
  store: PausedStore;
  tabId: number | null;
}): Promise<RecoveryResult> {
  const records = await deps.store.load();
  const result: RecoveryResult = { released: 0, failed: [] };
  if (records.length === 0) return result;
  const mine = records.filter((r) => r.tabId === deps.tabId);
  const outcomes = await Promise.allSettled(
    mine.map((r) =>
      Promise.resolve().then(() =>
        deps.cdp.send(targetOf(r), "Fetch.continueRequest", { requestId: r.fetchRequestId }),
      ),
    ),
  );
  outcomes.forEach((o, i) => {
    const rec = mine[i];
    if (!rec) return;
    if (o.status === "fulfilled") result.released++;
    else if (!GONE.test(errorMessage(o.reason))) {
      result.failed.push({ fetchRequestId: rec.fetchRequestId, error: errorMessage(o.reason) });
    }
  });
  await deps.store.save([]);
  return result;
}
