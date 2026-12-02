import type { Protocol } from "devtools-protocol";
import { CdpError, type Cdp } from "../session/cdp";

const WORLD_NAME = "darpan-repeater";
const EVAL_ERR_PREFIX = "__darpan_err:";
const STALE_CONTEXT = /cannot find context|context.*destroyed|invalid.*context|execution context/i;

type WorldEntry = { frameId: string; contextId: number };

export type FetchEvalOutcome =
  | { kind: "ok" }
  | { kind: "fetch-rejected"; message: string }
  | { kind: "eval-error"; message: string };

export interface IsolatedWorldRunner {
  evaluateFetch(
    tabId: number,
    markedUrl: string,
    followRedirects: boolean,
    canRetry?: () => boolean,
  ): Promise<FetchEvalOutcome>;
  invalidate(tabId: number): void;
  invalidateAll(): void;
  invalidateExcept(tabId: number): void;
}

/**
 * Runs on-demand `fetch()` inside a cached isolated world without ever calling `Runtime.enable`
 * or `Page.enable` (P1 Probe 7). Cache invalidates on tab detach, Document navigation, or stale
 * context errors.
 */
export function createIsolatedWorldRunner(
  cdp: Pick<Cdp, "send" | "on" | "onDetach">,
): IsolatedWorldRunner {
  const worlds = new Map<number, WorldEntry>();
  const creating = new Map<number, Promise<WorldEntry>>();
  const epochs = new Map<number, number>();

  const bump = (tabId: number): number => {
    const next = (epochs.get(tabId) ?? 0) + 1;
    epochs.set(tabId, next);
    return next;
  };

  function invalidate(tabId: number): void {
    bump(tabId);
    worlds.delete(tabId);
    creating.delete(tabId);
  }

  function invalidateAll(): void {
    for (const id of new Set([...worlds.keys(), ...creating.keys()])) invalidate(id);
  }

  function invalidateExcept(keepTabId: number): void {
    for (const id of new Set([...worlds.keys(), ...creating.keys()])) {
      if (id !== keepTabId) invalidate(id);
    }
  }

  cdp.onDetach((target) => {
    if (!target.sessionId && "tabId" in target) invalidate(target.tabId);
  });

  cdp.on("Network.requestWillBeSent", (target, p) => {
    if (target.sessionId || !("tabId" in target) || p.type !== "Document") return;
    const hit = worlds.get(target.tabId);
    if (!hit || p.frameId === undefined || hit.frameId === p.frameId) {
      invalidate(target.tabId);
    }
  });

  async function ensureWorld(tabId: number): Promise<WorldEntry> {
    const hit = worlds.get(tabId);
    if (hit) return hit;
    const inflight = creating.get(tabId);
    if (inflight) return inflight;

    const gen = epochs.get(tabId) ?? 0;
    const task = (async (): Promise<WorldEntry> => {
      const target = { tabId };
      const tree = await cdp.send(target, "Page.getFrameTree");
      const frameId = tree.frameTree.frame.id;
      const world = await cdp.send(target, "Page.createIsolatedWorld", {
        frameId,
        worldName: WORLD_NAME,
      });
      const entry = { frameId, contextId: world.executionContextId };
      if ((epochs.get(tabId) ?? 0) === gen) worlds.set(tabId, entry);
      return entry;
    })().finally(() => {
      if (creating.get(tabId) === task) creating.delete(tabId);
    });

    creating.set(tabId, task);
    return task;
  }

  async function runEvaluate(
    tabId: number,
    expression: string,
    canRetry?: () => boolean,
  ): Promise<Protocol.Runtime.EvaluateResponse> {
    const { contextId } = await ensureWorld(tabId);
    try {
      return await cdp.send({ tabId }, "Runtime.evaluate", {
        contextId,
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
    } catch (err) {
      if (err instanceof CdpError && STALE_CONTEXT.test(err.message) && (canRetry?.() ?? true)) {
        invalidate(tabId);
        const fresh = await ensureWorld(tabId);
        return cdp.send({ tabId }, "Runtime.evaluate", {
          contextId: fresh.contextId,
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
      }
      throw err;
    }
  }

  return {
    invalidate,
    invalidateAll,
    invalidateExcept,
    async evaluateFetch(tabId, markedUrl, followRedirects, canRetry): Promise<FetchEvalOutcome> {
      const redirect = followRedirects ? "follow" : "manual";
      const expression =
        `fetch(${JSON.stringify(markedUrl)},{credentials:"include",redirect:${JSON.stringify(redirect)}})` +
        `.then(()=>"ok",e=>${JSON.stringify(EVAL_ERR_PREFIX)}+String(e))`;
      const res = await runEvaluate(tabId, expression, canRetry);
      if (res.exceptionDetails) {
        const msg = res.exceptionDetails.exception?.description ?? res.exceptionDetails.text;
        return { kind: "eval-error", message: msg };
      }
      const value = res.result.value;
      if (typeof value === "string" && value.startsWith(EVAL_ERR_PREFIX)) {
        return { kind: "fetch-rejected", message: value.slice(EVAL_ERR_PREFIX.length) };
      }
      return { kind: "ok" };
    },
  };
}
