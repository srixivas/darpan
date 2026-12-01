import type { Cdp } from "./cdp";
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

  function set(next: SessionState): void {
    state = next;
    listeners.forEach((l) => l(next));
  }

  function publishAttached(info: { title: string; url: string }): void {
    if (tabId === null) return;
    set({ kind: "attached", tabId, ...info, children: [...children] });
  }

  async function releaseTab(): Promise<void> {
    if (tabId !== null) await attachApi.detach(tabId).catch(() => undefined);
  }

  async function enableAndPublish(id: number): Promise<void> {
    await enableRoot(cdp, id);
    const info = (await tabs.get(id)) ?? { title: "", url: "" };
    publishAttached(info);
    await store.save({ tabId: id });
  }

  async function attach(id: number): Promise<void> {
    if (tabId !== null) await detach("replaced");
    tabId = id;
    children = [];
    set({ kind: "attaching", tabId: id });
    try {
      await attachApi.attach(id);
      await enableAndPublish(id);
    } catch (err) {
      const message = errorMessage(err);
      await releaseTab();
      tabId = null;
      set(
        isRestrictedMessage(message)
          ? { kind: "detached", reason: "restricted" }
          : { kind: "error", tabId: id, message },
      );
    }
  }

  async function detach(reason: "user" | "replaced" = "user"): Promise<void> {
    await releaseTab();
    tabId = null;
    children = [];
    await store.save(null);
    set({ kind: "detached", reason });
  }

  async function restore(): Promise<void> {
    const rec = await store.load();
    if (!rec) return;
    tabId = rec.tabId;
    children = [];
    set({ kind: "attaching", tabId: rec.tabId });
    try {
      // After a service-worker restart the debugger session usually still exists.
      await attachApi.attach(rec.tabId).catch((err: unknown) => {
        if (!/already attached/i.test(errorMessage(err))) throw err;
      });
      await enableAndPublish(rec.tabId);
    } catch {
      tabId = null;
      await store.save(null);
      set({ kind: "detached" });
    }
  }

  cdp.on("Target.attachedToTarget", (target, params) => {
    if (tabId === null || !("tabId" in target) || target.tabId !== tabId) return;
    const { sessionId, targetInfo } = params;
    children.push({ sessionId, type: targetInfo.type, url: targetInfo.url });
    if (state.kind === "attached") publishAttached({ title: state.title, url: state.url });
    void setupChild(cdp, tabId, sessionId, targetInfo.type);
  });

  cdp.on("Target.detachedFromTarget", (target, params) => {
    if (tabId === null || !("tabId" in target) || target.tabId !== tabId) return;
    children = children.filter((c) => c.sessionId !== params.sessionId);
    if (state.kind === "attached") publishAttached({ title: state.title, url: state.url });
  });

  cdp.onDetach((target) => {
    if (tabId === null || !("tabId" in target) || target.tabId !== tabId) return;
    tabId = null;
    children = [];
    set({ kind: "detached", reason: "tab-closed" });
    void store.save(null);
  });

  return {
    attach,
    detach: () => detach("user"),
    restore,
    getState: () => state,
    onState(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
