import type { Protocol } from "devtools-protocol";
import { DEFAULT_SCOPE, patternsFor, type Scope } from "../../shared/filter/scope";
import type { CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { buildContinue } from "./edit";
import { autoContinues, pausedId, toPausedItem } from "./paused";
import { createPausedQueue } from "./queue";
import { releasePersisted } from "./recovery";
import { eachId, releaseItem, type Outcome } from "./release";
import { CHILD_FETCH_TYPES, fetchTargets, sameTab } from "./targets";
import type {
  ForwardResult,
  InterceptDeps,
  InterceptEngine,
  PausedItem,
  PausedRecord,
} from "./types";

export type * from "./types";

const noop = (): void => undefined;
const defaultLog = (msg: string, err: unknown): void => console.warn(`[darpan] ${msg}`, err);

export function createInterceptEngine(deps: InterceptDeps): InterceptEngine {
  const { cdp } = deps;
  const log = deps.log ?? defaultLog;
  let enabled = false;
  let scope: Scope = DEFAULT_SCOPE;
  // Records of the previous worker lifetime, read once; no save may land before this load.
  const persisted: Promise<PausedRecord[]> = deps.store.load().catch(() => []);
  const queue = createPausedQueue({ store: deps.store, badge: deps.badge, ready: persisted });
  const { remove, notify } = queue;
  // Ids whose release is running, so a second forward/drop cannot issue a second CDP call.
  const inflight = new Set<string>();
  let recovered = false;
  // Toggles, scope changes and recovery run one at a time, so the wire always matches the state.
  let ops: Promise<void> = Promise.resolve();

  function serial(fn: () => Promise<void>): Promise<void> {
    const run = ops.then(fn);
    ops = run.catch(noop);
    return run;
  }

  const patterns = (): Protocol.Fetch.RequestPattern[] => patternsFor(scope, "Request");

  async function eachSession(send: (t: CdpTarget) => Promise<unknown>): Promise<void> {
    await Promise.allSettled(fetchTargets(deps.sessions()).map(send));
  }

  const enableAll = (): Promise<void> =>
    eachSession((t) => cdp.send(t, "Fetch.enable", { patterns: patterns() }));

  /** Runs a release for a queued id at most once at a time. */
  async function settle(
    id: string,
    run: (item: PausedItem) => Promise<Outcome>,
  ): Promise<ForwardResult> {
    const item = queue.get(id);
    if (!item || inflight.has(id)) return { id, ok: false, warnings: [], error: "not paused" };
    inflight.add(id);
    try {
      return { id, ...(await run(item)) };
    } catch (err) {
      return { id, ok: false, warnings: [], error: errorMessage(err) };
    } finally {
      inflight.delete(id);
    }
  }

  /** The item leaves the queue whatever happens: after a failed plain continue nothing is left to try. */
  async function release(
    item: PausedItem,
    first: (() => Promise<unknown>) | null,
    warnings: string[],
  ) {
    try {
      return await releaseItem(cdp, item, first, warnings);
    } finally {
      remove((i) => i === item);
    }
  }

  const forward = (id: string, editedRaw?: string): Promise<ForwardResult> =>
    settle(id, async (item) => {
      if (editedRaw === undefined) return release(item, null, []);
      const built = buildContinue(item, editedRaw);
      if (!built.ok) return { ok: false, warnings: [], error: built.error };
      const send = () => cdp.send(item.target, "Fetch.continueRequest", built.params);
      const out = await release(item, send, built.warnings);
      if (out.ok && built.edited && item.networkId) {
        deps.collector.markIntercept(item.networkId, { edited: true });
      }
      return out;
    });

  const drop = (id: string): Promise<ForwardResult> =>
    settle(id, (item) => {
      const params = { requestId: item.fetchRequestId, errorReason: "BlockedByClient" as const };
      return release(item, () => cdp.send(item.target, "Fetch.failRequest", params), []);
    });

  async function releaseAll(): Promise<void> {
    await Promise.allSettled(queue.ids().map((id) => forward(id)));
  }

  async function disable(): Promise<void> {
    enabled = false;
    notify();
    // Fetch.disable also releases pauses, but continuing first keeps the queue and store in step.
    await releaseAll();
    await eachSession((t) => cdp.send(t, "Fetch.disable"));
  }

  async function recoverNow(tabId: number): Promise<void> {
    if (recovered) return;
    recovered = true;
    const records = await persisted;
    // The backstop's Fetch.disable releases live pauses too; release them properly first.
    if (enabled) await releaseAll();
    const result = await releasePersisted({ cdp, records, tabId });
    for (const f of result.failed) log("recovery failed: Fetch.continueRequest", f.error);
    if (enabled) await enableAll();
    queue.changed();
  }

  function onPaused(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): void {
    const continueIt = (): void => {
      cdp
        .send(target, "Fetch.continueRequest", { requestId: p.requestId })
        .catch((err: unknown) => log("auto-continue failed: Fetch.continueRequest", err));
    };
    const ours = "tabId" in target && target.tabId === deps.tabId();
    // Every pause we do not queue is released at once; one that was never ours must not hang either.
    if (!enabled || !ours || autoContinues(p, scope)) return continueIt();
    try {
      const item = toPausedItem(target, p, deps.now());
      if (item.networkId) deps.collector.markIntercept(item.networkId, { edited: false });
      queue.add(item);
    } catch (err) {
      log("queueing a pause failed; continuing it", err);
      remove((i) => i.id === pausedId(target.sessionId, p.requestId));
      continueIt();
    }
  }

  cdp.on("Fetch.requestPaused", onPaused);
  cdp.on("Target.detachedFromTarget", (target, p) => {
    remove((i) => i.target.sessionId === p.sessionId && sameTab(i.target, target));
  });
  // The debugger is gone, and with it every pause on that session: just forget them.
  cdp.onDetach((target) => {
    remove(
      (i) =>
        sameTab(i.target, target) && (!target.sessionId || i.target.sessionId === target.sessionId),
    );
  });

  return {
    getState: () => ({ requests: enabled, scope }),
    queue: () => queue.items(),
    setEnabled: (requests) =>
      serial(async () => {
        if (!requests) return disable();
        const tabId = deps.tabId();
        if (!recovered && tabId !== null) await recoverNow(tabId);
        enabled = true;
        notify();
        await enableAll();
      }),
    setScope: (next) =>
      serial(async () => {
        scope = next;
        notify();
        if (enabled) await enableAll();
      }),
    forward,
    drop,
    forwardMany: (ids) => eachId(ids, (id) => forward(id)),
    dropMany: (ids) => eachId(ids, drop),
    forwardAll: () =>
      serial(async () => {
        await releaseAll();
        await disable();
      }),
    releaseAll,
    recover: (tabId) => serial(() => recoverNow(tabId)),
    onChange: (l) => queue.onChange(l),
    childExtras(child) {
      if (!enabled || !CHILD_FETCH_TYPES.has(child.type)) return [];
      return [{ method: "Fetch.enable", params: { patterns: patterns() } }];
    },
  };
}
