import type { Protocol } from "devtools-protocol";
import type { ResponseMode } from "../../shared/dto";
import { DEFAULT_SCOPE, type Scope } from "../../shared/filter/scope";
import type { CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { createForwarders } from "./forward";
import { createPauseHandler } from "./pause-handler";
import { createPausedQueue } from "./queue";
import { releasePersisted } from "./recovery";
import { eachId, notPaused, releaseItem, type Outcome } from "./release";
import { createSerial } from "./serial";
import { CHILD_FETCH_TYPES, fetchPatterns, fetchTargets, sameTab } from "./targets";
import type * as T from "./types";

export type * from "./types";

const defaultLog = (msg: string, err: unknown): void => console.warn(`[darpan] ${msg}`, err);

export function createInterceptEngine(deps: T.InterceptDeps): T.InterceptEngine {
  const { cdp } = deps;
  const log = deps.log ?? defaultLog;
  let requests = false;
  let responseMode: ResponseMode = "marked";
  const responses = (): boolean => responseMode === "all";
  let scope: Scope = DEFAULT_SCOPE;
  // Records of the previous worker lifetime, read once; no save may land before this load.
  const persisted: Promise<T.PausedRecord[]> = deps.store.load().catch(() => []);
  const queue = createPausedQueue({
    store: deps.store,
    badge: deps.badge,
    ready: persisted,
    ...(deps.maxQueue !== undefined && { cap: deps.maxQueue }),
  });
  const { remove, notify } = queue;
  // Releases running, by id: a second forward/drop of the same id gets "not paused" instead of a
  // second CDP call, and bulk releases wait for them before Fetch.disable (which can't end a
  // pause with a stuck body read, P3b Q7).
  const inflight = new Map<string, Promise<T.ForwardResult>>();
  const drain = (): Promise<unknown> => Promise.allSettled([...inflight.values()]);
  let recovered = false;
  // Toggles, scope changes and recovery run one at a time, so the wire always matches the state.
  const serial = createSerial();
  const patterns = (): Protocol.Fetch.RequestPattern[] =>
    fetchPatterns(scope, requests, responses());

  async function eachSession(send: (t: CdpTarget) => Promise<unknown>): Promise<void> {
    await Promise.allSettled(fetchTargets(deps.sessions()).map(send));
  }

  /** Puts the wire in line with the state: enable with the current patterns, or disable. */
  async function apply(): Promise<void> {
    const list = patterns();
    // Fetch.disable also releases pauses, but continuing first keeps the queue and store in step.
    if (list.length === 0) await releaseAll();
    if (deps.fetch) {
      await deps.fetch.sync(list);
      return;
    }
    if (list.length > 0) return eachSession((t) => cdp.send(t, "Fetch.enable", { patterns: list }));
    await eachSession((t) => cdp.send(t, "Fetch.disable"));
  }

  /** Runs a release for a queued id at most once at a time. */
  function settle(
    id: string,
    run: (item: T.PausedItem) => Promise<Outcome>,
  ): Promise<T.ForwardResult> {
    if (!queue.get(id) || inflight.has(id)) return Promise.resolve(notPaused(id));
    const running = (async (): Promise<T.ForwardResult> => {
      try {
        // A body read still running decides how the item may be released (P3b Q7); wait for it.
        await handler.settled(id);
        const item = queue.get(id);
        return item ? { id, ...(await run(item)) } : notPaused(id);
      } catch (err) {
        return { id, ok: false, warnings: [], error: errorMessage(err) };
      }
    })().finally(() => inflight.delete(id));
    inflight.set(id, running);
    return running;
  }

  /** The item leaves the queue whatever happens: after a failed plain continue nothing is left to try. */
  async function release(
    item: T.PausedItem,
    first: (() => Promise<unknown>) | null,
    warnings: string[],
  ): Promise<Outcome> {
    try {
      return await releaseItem(cdp, item, first, warnings);
    } finally {
      remove((i) => i.id === item.id);
    }
  }

  const handler = createPauseHandler({
    cdp,
    queue,
    collector: deps.collector,
    log,
    now: deps.now,
    tabId: deps.tabId,
    state: () => ({ requests, responses: responses(), scope }),
  });

  const forwarders = createForwarders({
    cdp,
    collector: deps.collector,
    flags: handler.flags,
    responsesOn: responses,
    release,
  });

  const forward: T.InterceptEngine["forward"] = (id, raw, opts) =>
    settle(id, (item) =>
      item.stage === "response"
        ? forwarders.response(item, raw)
        : forwarders.request(item, raw, responseMode === "off" ? false : opts?.interceptResponse),
    );

  const drop = (id: string): Promise<T.ForwardResult> =>
    settle(id, (item) => {
      const params = { requestId: item.fetchRequestId, errorReason: "BlockedByClient" as const };
      return release(item, () => cdp.send(item.target, "Fetch.failRequest", params), []);
    });

  /** Continues every queued item (both stages), forgets response flags, waits for every release. */
  async function releaseAll(): Promise<void> {
    handler.forget();
    await Promise.allSettled(queue.ids().map((id) => forward(id)));
    await drain();
  }

  async function releaseStage(stage: T.Stage): Promise<void> {
    await eachId(
      queue.items().flatMap((i) => (i.stage === stage ? [i.id] : [])),
      (id) => forward(id),
    );
    await drain();
  }

  async function recoverNow(tabId: number): Promise<void> {
    if (recovered) return;
    recovered = true;
    const records = await persisted;
    const active = patterns().length > 0;
    // The backstop's Fetch.disable releases live pauses too; release them properly first.
    if (active) await releaseAll();
    else await drain();
    const result = await releasePersisted({
      cdp,
      records,
      tabId,
      ...(deps.fetch && { disable: deps.fetch.disable }),
    });
    for (const f of result.failed) log("recovery failed: Fetch.continueRequest", f.error);
    if (active) await apply();
    else if (deps.fetch) await deps.fetch.reapply();
    queue.changed();
  }

  /** Shared by request toggles: recover first on the first enable, then sync the wire. */
  async function toggle(set: () => void, on: boolean, stage: T.Stage): Promise<void> {
    const tabId = deps.tabId();
    if (on && !recovered && tabId !== null) await recoverNow(tabId);
    set();
    notify();
    if (!on) await releaseStage(stage);
    await apply();
  }

  async function applyResponseMode(next: ResponseMode): Promise<void> {
    const tabId = deps.tabId();
    if (next === "all") {
      if (!recovered && tabId !== null) await recoverNow(tabId);
      responseMode = "all";
      notify();
      await apply();
      return;
    }
    const hadAll = responseMode === "all";
    responseMode = next;
    if (next === "off") handler.forget();
    notify();
    if (hadAll || next === "off") await releaseStage("response");
    if (hadAll) await apply();
  }

  if (deps.fetch) deps.fetch.onPaused(handler.onPaused);
  else cdp.on("Fetch.requestPaused", handler.onPaused);
  cdp.on("Target.detachedFromTarget", (target, p) => {
    handler.forget(p.sessionId);
    remove((i) => i.target.sessionId === p.sessionId && sameTab(i.target, target));
  });
  // The debugger is gone, and with it every pause on that session: just forget them.
  cdp.onDetach((target) => {
    handler.forget(target.sessionId);
    remove(
      (i) =>
        sameTab(i.target, target) && (!target.sessionId || i.target.sessionId === target.sessionId),
    );
  });

  return {
    getState: () => ({
      requests,
      responses: responses(),
      responseMode,
      scope,
      overflow: queue.overflow(),
    }),
    queue: () => queue.items(),
    setEnabled: (on) => serial(() => toggle(() => (requests = on), on, "request")),
    setResponses: (on, mode) => serial(() => applyResponseMode(mode ?? (on ? "all" : "off"))),
    setScope: (next) =>
      serial(async () => {
        scope = next;
        notify();
        if (patterns().length > 0) await apply();
      }),
    forward,
    drop,
    forwardMany: (ids) => eachId(ids, (id) => forward(id)),
    dropMany: (ids) => eachId(ids, drop),
    forwardAll: () =>
      serial(async () => {
        await releaseAll();
        await toggle(() => (requests = false), false, "request");
      }),
    releaseAll,
    recover: (tabId) => serial(() => recoverNow(tabId)),
    onChange: (l) => queue.onChange(l),
    setDraft: (id, owner, edited) => queue.setDraft(id, owner, edited),
    hasDraft: (id, excluding) => queue.hasDraft(id, excluding),
    forgetDrafts: (owner) => queue.forgetDrafts(owner),
    childExtras(child) {
      const list = patterns();
      if (list.length === 0 || !CHILD_FETCH_TYPES.has(child.type)) return [];
      return [{ method: "Fetch.enable", params: { patterns: list } }];
    },
  };
}
