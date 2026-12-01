import type { Protocol } from "devtools-protocol";
import type { Collector } from "../capture/types";
import type { Cdp, CdpTarget } from "../session/cdp";
import type { Scope } from "../../shared/filter/scope";
import { isResponseStage, outOfScope, pausedId, toPausedItem } from "./paused";
import type { PausedQueue } from "./queue";
import { continueAt } from "./release";
import { loadResponseBody, responseId, toResponseItem } from "./response";
import type { PausedItem } from "./types";

export type PauseContext = {
  cdp: Pick<Cdp, "send">;
  queue: PausedQueue;
  collector: Pick<Collector, "markIntercept">;
  log: (msg: string, err: unknown) => void;
  now(): number;
  tabId(): number | null;
  state(): { requests: boolean; responses: boolean; scope: Scope };
  /** Per-request "intercept the response" flags, keyed by pausedId(sessionId, fetchRequestId). */
  flags: Set<string>;
  /** A release is running for this id, so the item must not be replaced. */
  busy(id: string): boolean;
};

/**
 * Decides, for each Fetch.requestPaused, whether to queue it or release it at once. Every pause
 * that is not queued is continued immediately; one that was never ours must not hang either.
 */
export function createPauseHandler(ctx: PauseContext) {
  const { cdp, queue, log } = ctx;

  function continueNow(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): void {
    // Network-error pauses have no response to continue, so they take continueRequest.
    const stage = p.responseStatusCode !== undefined ? "response" : "request";
    continueAt(cdp, target, p.requestId, stage).catch((err: unknown) =>
      log(
        `auto-continue failed: Fetch.continue${stage === "response" ? "Response" : "Request"}`,
        err,
      ),
    );
  }

  function wanted(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): boolean {
    const ours = "tabId" in target && target.tabId === ctx.tabId();
    const { requests, responses, scope } = ctx.state();
    if (!isResponseStage(p)) return ours && requests && !outOfScope(p, scope);
    // A flag is spent by its response, whether or not that response is queued.
    const flagged = ctx.flags.delete(pausedId(target.sessionId, p.requestId));
    if (!ours || p.responseStatusCode === undefined) return false;
    return flagged || (responses && !outOfScope(p, scope));
  }

  function loadBody(item: PausedItem): void {
    void loadResponseBody(cdp, item).then((body) => {
      if (ctx.busy(item.id)) return;
      queue.update(item.id, (i) => (i.response ? { ...i, response: { ...i.response, body } } : i));
    });
  }

  return (target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): void => {
    if (!wanted(target, p)) return continueNow(target, p);
    const response = isResponseStage(p);
    const id = (response ? responseId : pausedId)(target.sessionId, p.requestId);
    try {
      const item = (response ? toResponseItem : toPausedItem)(target, p, ctx.now());
      if (item.networkId) ctx.collector.markIntercept(item.networkId, {});
      queue.add(item);
      if (response && item.response?.body) loadBody(item);
    } catch (err) {
      log("queueing a pause failed; continuing it", err);
      queue.remove((i) => i.id === id);
      continueNow(target, p);
    }
  };
}
