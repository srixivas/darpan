import type { Protocol } from "devtools-protocol";
import type { RequestsPhase, ResponseMode } from "../../shared/dto";
import { DEFAULT_SCOPE, type Scope } from "../../shared/filter/scope";
import type { CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { boundedFetchSend, settleWithin } from "./bounded";
import { createForwarders } from "./forward";
import { createPauseHandler } from "./pause-handler";
import { createPausedQueue } from "./queue";
import { releasePersisted } from "./recovery";
import { eachId, notPaused, releaseItem, type Outcome } from "./release";
import { createSerial } from "./serial";
import {
  CHILD_FETCH_TYPES,
  fetchPatterns,
  fetchTargets,
  enableOutcome,
  sameTab,
  targetIds,
} from "./targets";
import type * as T from "./types";

export type * from "./types";

/** Pause before the single retry of children whose Fetch.enable failed. */
const UNCOVERED_RETRY_MS = 1000;
/** The most a bulk release waits for releases already running (a stuck body read can take 5 s). */
const DRAIN_MS = 1500;

const defaultLog = (msg: string, err: unknown): void => console.warn(`[darpan] ${msg}`, err);

export function createInterceptEngine(deps: T.InterceptDeps): T.InterceptEngine {
  const { cdp } = deps;
  const log = deps.log ?? defaultLog;
  // What the user asked for; patterns and the pause handler follow it at once. The phase says
  // how far the wire has got: "on" is reported only after Fetch.enable succeeded everywhere.
  let requests = false;
  // Set the moment the user turns requests off or forwards all, before the lock is reached, so
  // pauses arriving behind a slow step are continued at once instead of refilling the queue.
  let stopped = false;
  let phase: RequestsPhase = "off";
  let requestsError: string | undefined;
  let seq = 0;
  // Children that rejected Fetch.enable while the root accepted it.
  let uncovered = new Set<string>();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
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
    ...(deps.writeIntervalMs !== undefined && { writeIntervalMs: deps.writeIntervalMs }),
  });
  const { remove, notify } = queue;
  // Releases running, by id: a second forward/drop of the same id gets "not paused" instead of a
  // second CDP call, and bulk releases wait for them before Fetch.disable (which can't end a
  // pause with a stuck body read, P3b Q7).
  const inflight = new Map<string, Promise<T.ForwardResult>>();
  const drain = (): Promise<void> =>
    settleWithin(Promise.allSettled([...inflight.values()]), DRAIN_MS);
  let recovered = false;
  // Toggles, scope changes and recovery run one at a time, so the wire always matches the state.
  const serial = createSerial();
  const patterns = (): Protocol.Fetch.RequestPattern[] =>
    fetchPatterns(scope, requests, responses());

  /** A hung iframe or service-worker child must not hold the lock for a whole CDP timeout. */
  const sendBounded = (t: CdpTarget, method: "Fetch.enable" | "Fetch.disable", params?: object) => {
    return boundedFetchSend(Boolean(t.sessionId), cdp.send(t, method, params as never), method);
  };

  /** Sends to every Fetch session; a mandatory-root failure throws, children are best effort. */
  async function eachSession(send: (t: CdpTarget) => Promise<unknown>): Promise<string[]> {
    const targets = fetchTargets(deps.sessions());
    const results = await Promise.allSettled(targets.map(send));
    const outcome = enableOutcome(targets, results, deps.sessions());
    for (const c of outcome.uncovered) log(`Fetch failed on a ${c.type} child`, c.reason);
    return outcome.uncovered.map((c) => c.id);
  }

  /**
   * Puts the wire in line with the state: enable with the current patterns, or disable. Returns
   * the ids of children that could not be covered. The root is mandatory: its failure throws.
   */
  async function apply(): Promise<string[]> {
    const list = patterns();
    // Fetch.disable also releases pauses, but continuing first keeps the queue and store in step.
    if (list.length === 0) {
      await releaseAll();
      if (deps.fetch) await deps.fetch.sync([]);
      else await eachSession((t) => sendBounded(t, "Fetch.disable"));
      return [];
    }
    const enable = async (): Promise<string[]> => {
      if (deps.fetch) return deps.fetch.sync(list, { strict: true });
      const targets = fetchTargets(deps.sessions());
      const results = await Promise.allSettled(
        targets.map((t) => sendBounded(t, "Fetch.enable", { patterns: list })),
      );
      const outcome = enableOutcome(targets, results, deps.sessions());
      if (outcome.rootFailure) throw outcome.rootFailure.reason;
      for (const c of outcome.uncovered) log(`Fetch.enable failed on a ${c.type} child`, c.reason);
      return outcome.uncovered.map((c) => c.id);
    };
    // A child that attached while the enable ran may have been missed by the target list it used;
    // go again until the list holds still, so "on" never leaves a session unenforced.
    let missed: string[] = [];
    for (let tries = 0; tries < 3; tries++) {
      const before = targetIds(deps.sessions());
      const failed = await enable();
      const after = targetIds(deps.sessions());
      if (after.join() === before.join()) return failed;
      // Still moving on the last try: whatever appeared since is not known to be covered.
      missed = [...failed, ...after.filter((id) => !before.includes(id))];
    }
    return missed;
  }

  /** Recomputes coverage without failing the caller: scope and response changes, recovery. */
  async function reapply(): Promise<void> {
    try {
      setUncovered(await apply());
    } catch (err) {
      log("re-applying Fetch failed", err);
    }
  }

  function setUncovered(ids: string[]): void {
    uncovered = new Set(ids);
    // One more try later: a child that was still starting usually accepts it a moment on.
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
    if (ids.length > 0 && phase === "on") {
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void serial(async () => {
          if (phase !== "on" || uncovered.size === 0) return;
          await reapply();
          changed();
        });
      }, UNCOVERED_RETRY_MS);
    }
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
        handler.abortPlugins(id);
        await handler.settled(id);
        const item = queue.get(id);
        return item ? { id, ...(await run(item)) } : notPaused(id);
      } catch (err) {
        // Whatever failed, the item must not stay paused: continue it.
        const stuck = queue.get(id);
        if (stuck) await release(stuck, null, []).catch(() => undefined);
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
      queue.removeId(item.id);
    }
  }

  const handler = createPauseHandler({
    cdp,
    queue,
    collector: deps.collector,
    log,
    now: deps.now,
    tabId: deps.tabId,
    state: () => ({ requests: requests && !stopped, responses: responses(), scope }),
    isLiveTarget: (target) =>
      deps
        .sessions()
        .some(
          (s) =>
            sameTab(s.target, target) && (s.target.sessionId ?? undefined) === target.sessionId,
        ),
    ...(deps.plugins !== undefined && { plugins: deps.plugins }),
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

  const loadBody = (id: string): Promise<string | undefined> => handler.loadBody(id);

  const drop = (id: string): Promise<T.ForwardResult> =>
    settle(id, (item) => {
      const params = { requestId: item.fetchRequestId, errorReason: "BlockedByClient" as const };
      return release(item, () => cdp.send(item.target, "Fetch.failRequest", params), []);
    });

  /** Continues every queued item (both stages), forgets response flags, waits for every release. */
  async function releaseAll(): Promise<void> {
    handler.forget();
    await eachId(queue.ids(), (id) => forward(id), laneOf);
    await drain();
  }

  const laneOf = (id: string): string => queue.get(id)?.target.sessionId ?? "";

  async function releaseStage(stage: T.Stage): Promise<void> {
    await eachId(
      queue.items().flatMap((i) => (i.stage === stage ? [i.id] : [])),
      (id) => forward(id),
      laneOf,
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
    if (active) await reapply();
    else if (deps.fetch) await deps.fetch.reapply();
    queue.changed();
  }

  function changed(): void {
    seq++;
    notify();
  }

  /**
   * Request toggles. The state walks off -> enabling -> on (or on -> disabling -> off) and the
   * final phase is broadcast only once the wire matches; a failed enable lands back on "off" with
   * the error, so the UI never claims interception the browser is not enforcing.
   */
  async function toggle(on: boolean, stage: T.Stage): Promise<void> {
    const tabId = deps.tabId();
    try {
      if (on && !recovered && tabId !== null) await recoverNow(tabId);
    } catch (err) {
      requestsError = errorMessage(err);
      changed();
      return;
    }
    requests = on;
    requestsError = undefined;
    const settled: RequestsPhase = on ? "on" : "off";
    if (phase !== settled) {
      phase = on ? "enabling" : "disabling";
      changed();
    }
    try {
      if (!on) await releaseStage(stage);
      const failed = await apply();
      phase = settled;
      setUncovered(failed);
    } catch (err) {
      setUncovered([]);
      if (!on) {
        // The wish is off whatever went wrong; never leave "disabling" showing.
        phase = "off";
        changed();
        throw err;
      }
      requestsError = errorMessage(err);
      requests = false;
      phase = "off";
      // Targets that did get Fetch.enable must not keep pausing.
      await apply().catch((e: unknown) => log("undoing a failed enable failed", e));
    }
    changed();
  }

  async function applyResponseMode(next: ResponseMode): Promise<void> {
    const tabId = deps.tabId();
    if (next === "all") {
      if (!recovered && tabId !== null) await recoverNow(tabId);
      responseMode = "all";
      changed();
      await reapply();
      return;
    }
    const hadAll = responseMode === "all";
    responseMode = next;
    if (next === "off") handler.forget();
    changed();
    if (hadAll || next === "off") await releaseStage("response");
    if (hadAll) await reapply();
  }

  if (deps.fetch) deps.fetch.onPaused(handler.onPaused);
  else cdp.on("Fetch.requestPaused", handler.onPaused);
  cdp.on("Target.detachedFromTarget", (target, p) => {
    handler.forget(p.sessionId);
    if (uncovered.delete(p.sessionId)) changed();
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
      requests: phase === "on" || phase === "disabling",
      requestsPhase: phase,
      seq,
      uncovered: uncovered.size,
      ...(requestsError !== undefined && { requestsError }),
      responses: responses(),
      responseMode,
      scope,
      overflow: queue.overflow(),
    }),
    queue: () => queue.items(),
    stopQueuing() {
      stopped = true;
    },
    setEnabled(on) {
      stopped = !on;
      // Joins the lock in call order, but turning off frees the queued requests at once rather
      // than behind a toggle that is waiting on a slow child.
      const turn = serial(() => toggle(on, "request"));
      return on ? turn : Promise.all([releaseStage("request"), turn]).then(() => undefined);
    },
    setResponses: (on, mode) => serial(() => applyResponseMode(mode ?? (on ? "all" : "off"))),
    setScope: (next) =>
      serial(async () => {
        scope = next;
        changed();
        if (patterns().length > 0) await reapply();
      }),
    forward,
    drop,
    loadBody,
    forwardMany: (ids) => eachId(ids, (id) => forward(id)),
    dropMany: (ids) => eachId(ids, drop),
    forwardAll() {
      stopped = true;
      const turn = serial(() => toggle(false, "request"));
      return Promise.all([releaseAll(), turn]).then(() => undefined);
    },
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
