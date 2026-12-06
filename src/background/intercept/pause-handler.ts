import type { Protocol } from "devtools-protocol";
import type { Collector } from "../capture/types";
import type { Cdp, CdpTarget } from "../session/cdp";
import type { Scope } from "../../shared/filter/scope";
import type { Body } from "../../shared/http";
import { applyPluginTransform, toPauseTransformInput } from "../plugins/apply";
import type { PluginHost } from "../plugins/host";
import { BoundedSet } from "./bounded-set";
import { isResponseStage, outOfScope, pausedId, toPausedItem } from "./paused";
import { DEFAULT_MAX_QUEUE, type PausedQueue } from "./queue";
import { continueAt } from "./release";
import { COMPRESSED_NOT_LOADED } from "../../shared/lazy-body";
import {
  base64ByteLength,
  loadResponseBody,
  MAX_BODY_BYTES,
  responseId,
  skipReadReason,
  toResponseItem,
} from "./response";
import type { PausedItem } from "./types";

// A batch forward flags up to a whole queue (and a redirect keeps its flag one hop longer), so the
// bound must exceed the queue or a large batch silently loses its response interception.
const MAX_FLAGS = DEFAULT_MAX_QUEUE * 2;
/** Most a pause may queue past the cap when it is a response someone asked to intercept. */
const FLAGGED_RESERVE = 50;
/**
 * Decoded body bytes the worker may hold for queued responses, counting each read in flight as a
 * whole edit cap (its size is unknown until Chrome has materialized it).
 */
export const BODY_BUDGET_BYTES = 64 * 1024 * 1024;
export const BUDGET_SPENT =
  "not loaded: too many response bodies are held in memory; forward some first. It continues untouched.";

export type PauseContext = {
  cdp: Pick<Cdp, "send">;
  queue: PausedQueue;
  collector: Pick<
    Collector,
    "markIntercept" | "pendingResponseExtra" | "initiatorFor" | "onInitiator"
  >;
  log: (msg: string, err: unknown) => void;
  now(): number;
  tabId(): number | null;
  state(): { requests: boolean; responses: boolean; scope: Scope };
  isLiveTarget?: (target: CdpTarget) => boolean;
  plugins?: Pick<PluginHost, "hasPlugins" | "transformPause"> &
    Partial<Pick<PluginHost, "abortInFlight">>;
};

/** HEAD, 204 and 304 carry no body, whatever Content-Encoding they advertise. */
const bodyless = (p: Protocol.Fetch.RequestPausedEvent): boolean =>
  p.request.method === "HEAD" || p.responseStatusCode === 204 || p.responseStatusCode === 304;

function setCookiesOf(extra: { headers: Record<string, string> } | undefined): string[] {
  const entry = Object.entries(extra?.headers ?? {}).find(
    ([k]) => k.toLowerCase() === "set-cookie",
  );
  return entry ? entry[1].split("\n") : [];
}

/** Per-request "intercept the response" flags, keyed by pausedId(sessionId, fetchRequestId). */
export type ResponseFlags = Pick<Set<string>, "add" | "delete" | "has">;

export interface PauseHandler {
  onPaused(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): void;
  /** Waits for a pending body read of this item (bounded by the read timeout). */
  settled(id: string): Promise<void>;
  /** Cancels plugin hooks running for this pause id so a release does not wait for them. */
  abortPlugins(id: string): void;
  flags: ResponseFlags;
  /** Forgets flags of a detached session, or all of them. */
  forget(sessionId?: string): void;
  /**
   * "Load body" on a compressed response that was left unread. Resolves to an error text when the
   * item can't be loaded; the response is never changed or failed by a refusal.
   */
  loadBody(id: string): Promise<string | undefined>;
}

/**
 * Decides, for each Fetch.requestPaused, whether to queue it or release it at once. Every pause
 * that is not queued is continued immediately; one that was never ours must not hang either.
 * Also owns the per-request "intercept the response" flags (keyed by pausedId) and body reads.
 */
export function createPauseHandler(ctx: PauseContext): PauseHandler {
  const { cdp, queue, log } = ctx;
  const isOurs = (target: CdpTarget): boolean => "tabId" in target && target.tabId === ctx.tabId();
  const flags = new BoundedSet<string>(MAX_FLAGS);
  // Flags spent on a redirect, waiting for the follow-up hop (`redirectedRequestId`, P3b Q9).
  const carried = new BoundedSet<string>(MAX_FLAGS);
  const reads = new Map<string, Promise<void>>();
  let inflightReads = 0;

  /** Whether another read fits the memory budget: what queued bodies hold plus one cap per read. */
  function budgetAllows(): boolean {
    let held = 0;
    for (const i of queue.items()) {
      const body = i.response?.body;
      if (body && body.unavailable === undefined) held += base64ByteLength(body.base64);
    }
    return held + (inflightReads + 1) * MAX_BODY_BYTES <= BODY_BUDGET_BYTES;
  }
  let forgetEpoch = 0;
  const sessionEpoch = new Map<string, number>();

  ctx.collector.onInitiator((ev, initiator) => {
    const items = queue.items().filter((i) => i.networkId === ev.requestId && isOurs(i.target));
    if (items.length === 0) return;
    const exact = items.filter((i) => i.target.sessionId === ev.sessionId);
    if (exact.length > 0) {
      for (const item of exact) {
        queue.update(item.id, (cur) => ({ ...cur, initiator }));
      }
      return;
    }
    if (ev.sessionId === undefined) return;
    for (const item of items) {
      if (item.target.sessionId !== undefined) continue;
      queue.update(item.id, (cur) => (cur.initiator ? cur : { ...cur, initiator }));
    }
  });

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
    const { requests, scope } = ctx.state();
    if (isOurs(target) && requests && !outOfScope(p, scope)) return false;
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
    const ours = isOurs(target);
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
    const read = queue
      .saved()
      .then(async (saved) => {
        if (!saved) {
          setBody(
            item.id,
            { base64: "", unavailable: "body not loaded: paused state could not be saved" },
            false,
          );
          return;
        }
        inflightReads++;
        const { body, stuck } = await loadResponseBody(cdp, item).finally(() => inflightReads--);
        setBody(item.id, body, stuck);
        if (ctx.plugins?.hasPlugins && !stuck && body.unavailable === undefined) {
          // A plugin must never keep the item from being released: any failure keeps it unedited.
          try {
            const updated = queue.get(item.id);
            const edit = updated
              ? await ctx.plugins.transformPause(toPauseTransformInput(updated))
              : null;
            if (edit) queue.update(item.id, (cur) => applyPluginTransform(cur, edit));
          } catch (err) {
            log("plugin transform of a response failed; keeping it unchanged", err);
          }
        }
      })
      .catch((err: unknown) => log("reading a response body failed", err))
      .finally(() => reads.delete(item.id));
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
    const response = isResponseStage(p);
    const id = (response ? responseId : pausedId)(target.sessionId, p.requestId);
    try {
      if (!response && carryOver(target, p)) return;
      const want = wanted(target, p);
      if (!want.queue) return continueNow(target, p);
      // A response someone asked for keeps a little headroom past the cap, so a flood of plain
      // requests cannot silently cancel it.
      if (queue.full(response && want.flagged ? FLAGGED_RESERVE : 0)) {
        // A flood must not grow the queue without bound; the UI shows how many went through.
        queue.overflowed();
        return continueNow(target, p);
      }
      const cookies = response
        ? setCookiesOf(
            ctx.collector.pendingResponseExtra(p.networkId ?? "", p.responseStatusCode ?? 0),
          )
        : [];
      const item = response
        ? toResponseItem(target, p, ctx.now(), cookies)
        : toPausedItem(target, p, ctx.now());
      if (item.networkId) {
        ctx.collector.markIntercept(item.networkId, {});
        const initiator = ctx.collector.initiatorFor(item.networkId, target.sessionId);
        if (initiator) item.initiator = initiator;
      }
      // A marked response is one the user chose to hold and edit, so its compressed body is read.
      const skip = item.response?.body ? skipReadReason(item, MAX_BODY_BYTES, want.flagged) : null;
      if (skip === COMPRESSED_NOT_LOADED && item.response && bodyless(p)) {
        item.response.body = { base64: "" }; // nothing to decode, nothing to load
      } else if (skip !== null && item.response) {
        item.response.body = { base64: "", unavailable: skip };
      } else if (item.response?.body && !budgetAllows()) {
        item.response.body = { base64: "", unavailable: BUDGET_SPENT };
      } else if (item.response?.body) {
        item.readPending = true; // its save is queued with the item, before the read starts
      }
      // Fast-path when no plugins are registered: zero async overhead or latency.
      if (!ctx.plugins?.hasPlugins || item.readPending) {
        queue.add(item);
        if (item.redirect && want.flagged) carried.add(pausedId(target.sessionId, p.requestId));
        if (item.readPending) startRead(item);
        return;
      }
      void queueWithPlugins(target, p, item, response, want.flagged);
    } catch (err) {
      log("queueing a pause failed; continuing it", err);
      queue.remove((i) => i.id === id);
      continueNow(target, p);
    }
  }

  async function queueWithPlugins(
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
    item: PausedItem,
    response: boolean,
    flagged: boolean,
  ): Promise<void> {
    const epoch = forgetEpoch;
    const sEpoch = target.sessionId !== undefined ? (sessionEpoch.get(target.sessionId) ?? 0) : 0;
    try {
      const edit = await ctx.plugins?.transformPause(toPauseTransformInput(item));
      const forgottenAll = forgetEpoch !== epoch;
      const forgottenSession =
        target.sessionId !== undefined && (sessionEpoch.get(target.sessionId) ?? 0) !== sEpoch;
      const liveFlagged = flagged && !forgottenAll && !forgottenSession;
      const live = !forgottenSession && (ctx.isLiveTarget?.(target) ?? true);
      const { requests, responses } = ctx.state();
      const stillWanted =
        isOurs(target) && live && (response ? liveFlagged || responses : requests);
      if (!stillWanted) return continueNow(target, p);
      if (queue.full(response && liveFlagged ? FLAGGED_RESERVE : 0)) {
        queue.overflowed();
        return continueNow(target, p);
      }
      const finalItem = edit ? applyPluginTransform(item, edit) : item;
      queue.add(finalItem);
      if (finalItem.redirect && liveFlagged) carried.add(pausedId(target.sessionId, p.requestId));
    } catch (err) {
      log("queueing a pause failed; continuing it", err);
      queue.remove((i) => i.id === item.id);
      continueNow(target, p);
    }
  }

  async function loadBody(id: string): Promise<string | undefined> {
    const item = queue.get(id);
    if (item?.response?.body?.unavailable !== COMPRESSED_NOT_LOADED || item.readPending) {
      return "this body can't be loaded";
    }
    if (!budgetAllows()) return BUDGET_SPENT;
    const reading: PausedItem = { ...item, readPending: true };
    queue.update(id, () => reading);
    startRead(reading);
    return undefined;
  }

  return {
    loadBody,
    onPaused,
    settled: (id) => reads.get(id) ?? Promise.resolve(),
    abortPlugins: (id) => ctx.plugins?.abortInFlight?.((hookId) => hookId === id),
    flags,
    forget(sessionId) {
      ctx.plugins?.abortInFlight?.(
        sessionId === undefined ? undefined : (id) => id.startsWith(`${sessionId}:`),
      );
      if (sessionId === undefined) forgetEpoch++;
      else sessionEpoch.set(sessionId, (sessionEpoch.get(sessionId) ?? 0) + 1);
      for (const set of [flags, carried]) {
        if (sessionId === undefined) set.clear();
        else for (const key of set) if (key.startsWith(`${sessionId}:`)) set.delete(key);
      }
    },
  };
}
