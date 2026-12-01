import type { Protocol } from "devtools-protocol";
import type { Collector } from "../capture/types";
import type { Cdp, CdpTarget } from "../session/cdp";
import type { Scope } from "../../shared/filter/scope";
import type { Body } from "../../shared/http";
import { BoundedSet } from "./bounded-set";
import { isResponseStage, outOfScope, pausedId, toPausedItem } from "./paused";
import type { PausedQueue } from "./queue";
import { continueAt } from "./release";
import { loadResponseBody, responseId, skipReadReason, toResponseItem } from "./response";
import type { PausedItem } from "./types";

const MAX_FLAGS = 256;

export type PauseContext = {
  cdp: Pick<Cdp, "send">;
  queue: PausedQueue;
  collector: Pick<Collector, "markIntercept" | "pendingResponseExtra">;
  log: (msg: string, err: unknown) => void;
  now(): number;
  tabId(): number | null;
  state(): { requests: boolean; responses: boolean; scope: Scope };
};

function setCookiesOf(extra: { headers: Record<string, string> } | undefined): string[] {
  const entry = Object.entries(extra?.headers ?? {}).find(
    ([k]) => k.toLowerCase() === "set-cookie",
  );
  return entry ? entry[1].split("\n") : [];
}

/**
 * Decides, for each Fetch.requestPaused, whether to queue it or release it at once. Every pause
 * that is not queued is continued immediately; one that was never ours must not hang either.
 * Also owns the per-request "intercept the response" flags (keyed by pausedId) and body reads.
 */
export function createPauseHandler(ctx: PauseContext) {
  const { cdp, queue, log } = ctx;
  const flags = new BoundedSet<string>(MAX_FLAGS);
  // Flags spent on a redirect, waiting for the follow-up hop (`redirectedRequestId`, P3b Q9).
  const carried = new BoundedSet<string>(MAX_FLAGS);
  const reads = new Map<string, Promise<void>>();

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

  /**
   * A follow-up hop of a flagged redirect keeps the flag, so the final response pauses. An in-scope
   * hop is queued like any request while request interception is on (false: not handled here);
   * any other hop is continued at once, asking for its response.
   */
  function carryOver(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): boolean {
    const from = p.redirectedRequestId;
    if (from === undefined || !carried.delete(pausedId(target.sessionId, from))) return false;
    const key = pausedId(target.sessionId, p.requestId);
    flags.add(key);
    const ours = "tabId" in target && target.tabId === ctx.tabId();
    const { requests, scope } = ctx.state();
    if (ours && requests && !outOfScope(p, scope)) return false;
    cdp
      .send(target, "Fetch.continueRequest", { requestId: p.requestId, interceptResponse: true })
      .catch((err: unknown) => {
        log("redirect follow-up failed: Fetch.continueRequest", err);
        flags.delete(key);
        continueNow(target, p);
      });
    return true;
  }

  /** Whether to queue the pause, and whether a per-request flag asked for it. */
  function wanted(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent) {
    const ours = "tabId" in target && target.tabId === ctx.tabId();
    const { requests, responses, scope } = ctx.state();
    if (!isResponseStage(p))
      return { queue: ours && requests && !outOfScope(p, scope), flagged: false };
    // A flag is spent by its response, whether or not that response is queued.
    const flagged = flags.delete(pausedId(target.sessionId, p.requestId));
    if (!ours || p.responseStatusCode === undefined) return { queue: false, flagged };
    return { queue: flagged || (responses && !outOfScope(p, scope)), flagged };
  }

  /** Starts the body read of a queued item marked readPending (see onPaused). */
  function startRead(item: PausedItem): void {
    const read = loadResponseBody(cdp, item).then(({ body, stuck }) => {
      reads.delete(item.id);
      setBody(item.id, body, stuck);
    });
    reads.set(item.id, read);
  }

  function setBody(id: string, body: Body, stuck: boolean): void {
    queue.update(id, (i) => {
      if (!i.response) return i;
      const next: PausedItem = { ...i, response: { ...i.response, body } };
      delete next.readPending; // the read is over: a stuck one is tracked by mustTerminate
      if (stuck) next.mustTerminate = true;
      return next;
    });
  }

  function onPaused(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): void {
    if (!isResponseStage(p) && carryOver(target, p)) return;
    const want = wanted(target, p);
    if (!want.queue) return continueNow(target, p);
    const response = isResponseStage(p);
    const id = (response ? responseId : pausedId)(target.sessionId, p.requestId);
    try {
      const cookies = response
        ? setCookiesOf(
            ctx.collector.pendingResponseExtra(p.networkId ?? "", p.responseStatusCode ?? 0),
          )
        : [];
      const item = response
        ? toResponseItem(target, p, ctx.now(), cookies)
        : toPausedItem(target, p, ctx.now());
      if (item.networkId) ctx.collector.markIntercept(item.networkId, {});
      const skip = item.response?.body ? skipReadReason(item) : null;
      if (skip !== null && item.response) {
        item.response.body = { base64: "", unavailable: skip };
      } else if (item.response?.body) {
        item.readPending = true; // persisted with the item, before the read can start
      }
      queue.add(item);
      if (item.redirect && want.flagged) carried.add(pausedId(target.sessionId, p.requestId));
      if (item.readPending) startRead(item);
    } catch (err) {
      log("queueing a pause failed; continuing it", err);
      queue.remove((i) => i.id === id);
      continueNow(target, p);
    }
  }

  return {
    onPaused,
    /** Waits for a pending body read of this item (bounded by the read timeout). */
    settled: (id: string): Promise<void> => reads.get(id) ?? Promise.resolve(),
    flag: (key: string): void => void flags.add(key),
    unflag: (key: string): void => void flags.delete(key),
    isFlagged: (key: string): boolean => flags.has(key),
    /** Forgets flags of a detached session, or all of them. */
    forget(sessionId?: string): void {
      for (const set of [flags, carried]) {
        if (sessionId === undefined) set.clear();
        else for (const key of set) if (key.startsWith(`${sessionId}:`)) set.delete(key);
      }
    },
  };
}
