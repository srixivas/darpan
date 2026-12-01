import type { Protocol } from "devtools-protocol";
import { DEFAULT_SCOPE, patternsFor, type Scope } from "../../shared/filter/scope";
import type { CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { buildContinue } from "./edit";
import { autoContinues, toPausedItem, toRecord } from "./paused";
import { CHILD_FETCH_TYPES, fetchTargets, sameTab } from "./targets";
import type { ForwardResult, InterceptDeps, InterceptEngine, PausedItem } from "./types";

export type * from "./types";

const noop = (): void => undefined;

export function createInterceptEngine(deps: InterceptDeps): InterceptEngine {
  const { cdp } = deps;
  let enabled = false;
  let scope: Scope = DEFAULT_SCOPE;
  const queue = new Map<string, PausedItem>();
  // Ids whose release is running, so a second forward/drop cannot issue a second CDP call.
  const inflight = new Set<string>();
  const listeners = new Set<() => void>();
  let saving: Promise<void> = Promise.resolve();

  function notify(): void {
    for (const l of listeners) {
      try {
        l();
      } catch {
        // a faulty listener must not break interception
      }
    }
  }

  /** Every queue change is persisted, so a restarted service worker can release what was paused. */
  function changed(): void {
    const items = [...queue.values()];
    const records = items.flatMap((i) =>
      "tabId" in i.target ? [toRecord(i, i.target.tabId)] : [],
    );
    // Chained so writes land in order and the last one reflects the current queue.
    saving = saving.then(() => deps.store.save(records)).catch(noop);
    deps.badge(items.length);
    notify();
  }

  function remove(pred: (i: PausedItem) => boolean): void {
    let any = false;
    for (const [id, item] of queue) {
      if (pred(item)) any = queue.delete(id) || any;
    }
    if (any) changed();
  }

  const plainContinue = (target: CdpTarget, requestId: string): Promise<unknown> =>
    cdp.send(target, "Fetch.continueRequest", { requestId });

  const patterns = (): Protocol.Fetch.RequestPattern[] => patternsFor(scope, "Request");

  async function eachSession(send: (t: CdpTarget) => Promise<unknown>): Promise<void> {
    await Promise.allSettled(fetchTargets(deps.sessions()).map(send));
  }

  const enableAll = (): Promise<void> =>
    eachSession((t) => cdp.send(t, "Fetch.enable", { patterns: patterns() }));

  type Outcome = { ok: boolean; warnings: string[]; error?: string };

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
    } finally {
      inflight.delete(id);
    }
  }

  /**
   * Any failure falls back to a plain continue, so nothing stays paused; the item always leaves the
   * queue, because there is nothing left to retry once a plain continue has failed.
   */
  async function release(
    item: PausedItem,
    first: (() => Promise<unknown>) | null,
    warnings: string[],
  ): Promise<Outcome> {
    const plain = (): Promise<unknown> => plainContinue(item.target, item.fetchRequestId);
    try {
      await (first ?? plain)();
      return { ok: true, warnings };
    } catch (err) {
      if (first) await plain().catch(noop);
      return { ok: false, warnings, error: errorMessage(err) };
    } finally {
      remove((i) => i === item);
    }
  }

  const forward = (id: string, editedRaw?: string): Promise<ForwardResult> =>
    settle(id, async (item) => {
      if (editedRaw === undefined) {
        return release(item, null, []);
      }
      const built = buildContinue(item, editedRaw);
      if (!built.ok) return { ok: false, warnings: [], error: built.error };
      const out = await release(
        item,
        () => cdp.send(item.target, "Fetch.continueRequest", built.params),
        built.warnings,
      );
      if (out.ok && built.edited && item.networkId) {
        deps.collector.markIntercept(item.networkId, { edited: true });
      }
      return out;
    });

  const drop = (id: string): Promise<ForwardResult> =>
    settle(id, (item) =>
      release(
        item,
        () =>
          cdp.send(item.target, "Fetch.failRequest", {
            requestId: item.fetchRequestId,
            errorReason: "BlockedByClient",
          }),
        [],
      ),
    );

  async function releaseAll(): Promise<void> {
    await Promise.allSettled([...queue.keys()].map((id) => forward(id)));
  }

  async function setEnabled(requests: boolean): Promise<void> {
    enabled = requests;
    notify();
    if (requests) return enableAll();
    // Fetch.disable also releases pauses, but continuing first keeps the queue and store in step.
    await releaseAll();
    await eachSession((t) => cdp.send(t, "Fetch.disable"));
  }

  function onPaused(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): void {
    const ours = "tabId" in target && target.tabId === deps.tabId();
    // Every pause we do not queue is released at once; one that was never ours must not hang either.
    if (!enabled || !ours || autoContinues(p, scope)) {
      plainContinue(target, p.requestId).catch(noop);
      return;
    }
    const item = toPausedItem(target, p, deps.now());
    queue.set(item.id, item);
    if (item.networkId) deps.collector.markIntercept(item.networkId, { edited: false });
    changed();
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
    queue: () => [...queue.values()],
    setEnabled,
    async setScope(next) {
      scope = next;
      notify();
      if (enabled) await enableAll();
    },
    forward,
    drop,
    async forwardAll() {
      await releaseAll();
      await setEnabled(false);
    },
    releaseAll,
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    childExtras(child) {
      if (!enabled || !CHILD_FETCH_TYPES.has(child.type)) return [];
      return [{ method: "Fetch.enable", params: { patterns: patterns() } }];
    },
  };
}
