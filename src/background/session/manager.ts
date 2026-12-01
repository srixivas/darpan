import type { Cdp, CdpTarget } from "./cdp";
import { enableRoot, setupChild } from "./children";
import {
  errorMessage,
  isRestrictedMessage,
  type AttachApi,
  type ChildTarget,
  type SessionState,
  type SessionStore,
  type TabInfo,
} from "./state";

export type { AttachApi, ChildTarget, SessionState, SessionStore, TabInfo } from "./state";

class Stale extends Error {}

export interface SessionManager {
  attach(tabId: number): Promise<void>;
  detach(): Promise<void>;
  restore(): Promise<void>;
  getState(): SessionState;
  onState(l: (s: SessionState) => void): () => void;
}

export function createSessionManager(deps: {
  cdp: Cdp;
  attachApi: AttachApi;
  store: SessionStore;
  tabs: TabInfo;
}): SessionManager {
  const { cdp, attachApi, store, tabs } = deps;
  let state: SessionState = { kind: "detached" };
  let tabId: number | null = null;
  let children: ChildTarget[] = [];
  const listeners = new Set<(s: SessionState) => void>();

  // Every operation takes a new epoch; a continuation from an older epoch must not touch shared state.
  let epoch = 0;

  function set(next: SessionState): void {
    state = next;
    for (const l of listeners) {
      try {
        l(next);
      } catch {
        // a faulty listener must not break session handling
      }
    }
  }

  function publishAttached(id: number, info: { title: string; url: string }): void {
    set({ kind: "attached", tabId: id, ...info, children: [...children] });
  }

  // Best-effort cleanup: failures such as "not attached" are expected and intentionally ignored.
  async function releaseTab(id: number): Promise<void> {
    await attachApi.detach(id).catch(() => undefined);
  }

  type BringUp = { status: "ok" | "stale" } | { status: "failed"; err: unknown };

  /** Shared bring-up for attach and restore; never touches shared state once superseded. */
  async function bringUp(id: number, gen: number, connect: () => Promise<void>): Promise<BringUp> {
    try {
      await connect();
      if (gen !== epoch) throw new Stale();
      await enableRoot(cdp, id);
      if (gen !== epoch) throw new Stale();
      const info = (await tabs.get(id)) ?? { title: "", url: "" };
      if (gen !== epoch) throw new Stale();
      publishAttached(id, info);
      await store.save({ tabId: id });
      return { status: "ok" };
    } catch (err) {
      // A newer operation owns the state; only drop our debugger if it isn't that operation's tab.
      if (gen !== epoch) {
        if (tabId !== id) await releaseTab(id);
        return { status: "stale" };
      }
      await releaseTab(id);
      if (gen !== epoch) return { status: "stale" };
      tabId = null;
      children = [];
      await store.save(null);
      if (gen !== epoch) return { status: "stale" };
      return { status: "failed", err };
    }
  }

  async function attach(id: number): Promise<void> {
    if (state.kind === "attached" && tabId === id) return;
    const gen = ++epoch;
    const previous = tabId;
    tabId = id;
    children = [];
    set({ kind: "attaching", tabId: id });
    if (previous !== null && previous !== id) await releaseTab(previous);
    if (gen !== epoch) return;
    const result = await bringUp(id, gen, () => attachApi.attach(id));
    if (result.status !== "failed") return;
    const message = errorMessage(result.err);
    set(
      isRestrictedMessage(message)
        ? { kind: "detached", reason: "restricted" }
        : { kind: "error", tabId: id, message },
    );
  }

  async function detach(): Promise<void> {
    const gen = ++epoch;
    const id = tabId;
    tabId = null;
    children = [];
    if (id !== null) await releaseTab(id);
    if (gen !== epoch) return;
    await store.save(null);
    if (gen !== epoch) return;
    set({ kind: "detached", reason: "user" });
  }

  async function restore(): Promise<void> {
    const gen = ++epoch;
    const rec = await store.load();
    if (!rec || gen !== epoch) return;
    const id = rec.tabId;
    tabId = id;
    children = [];
    set({ kind: "attaching", tabId: id });
    const result = await bringUp(id, gen, () =>
      // After a service-worker restart the debugger session usually still exists.
      attachApi.attach(id).catch((err: unknown) => {
        if (!/already attached/i.test(errorMessage(err))) throw err;
      }),
    );
    if (result.status === "failed") set({ kind: "detached" });
  }

  const isOurTab = (target: CdpTarget): boolean =>
    tabId !== null && "tabId" in target && target.tabId === tabId;

  cdp.on("Target.attachedToTarget", (target, params) => {
    const { sessionId, targetInfo } = params;
    // Resume any waiting child even before we know our tab (e.g. an event that woke a restarted
    // service worker); every event from chrome.debugger belongs to our own session.
    if ("tabId" in target && (params.waitingForDebugger || isOurTab(target))) {
      void setupChild(cdp, target.tabId, sessionId, targetInfo.type);
    }
    if (!isOurTab(target)) return;
    children.push({ sessionId, type: targetInfo.type, url: targetInfo.url });
    if (state.kind === "attached" && tabId !== null) {
      publishAttached(tabId, { title: state.title, url: state.url });
    }
  });

  cdp.on("Target.detachedFromTarget", (target, params) => {
    if (!isOurTab(target) || tabId === null) return;
    children = children.filter((c) => c.sessionId !== params.sessionId);
    if (state.kind === "attached") publishAttached(tabId, { title: state.title, url: state.url });
  });

  cdp.onDetach((target) => {
    if (!isOurTab(target)) return;
    epoch++;
    tabId = null;
    children = [];
    set({ kind: "detached", reason: "tab-closed" });
    void store.save(null);
  });

  return {
    attach,
    detach,
    restore,
    getState: () => state,
    onState(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
