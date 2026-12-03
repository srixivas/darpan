import type { Cdp, CdpTarget } from "./cdp";
import { enableRoot, setupChild, type ChildSetupExtras } from "./children";
import {
  errorMessage,
  isRestrictedMessage,
  type AttachApi,
  type ChildTarget,
  type ContextType,
  type SessionState,
  type SessionStore,
  type TabEvents,
  type TabInfo,
} from "./state";
import type { DetachReason } from "../../shared/dto";

export type { ChildExtra, ChildSetupExtras } from "./children";
export type {
  AttachApi,
  ChildTarget,
  ContextType,
  SessionState,
  SessionStore,
  TabEvents,
  TabInfo,
} from "./state";

class Stale extends Error {}

const noop = (): void => undefined;
// What chrome.debugger.onDetach says; anything newer than this table is shown as "unknown".
const DETACH_REASONS: Readonly<Record<string, DetachReason>> = {
  target_closed: "tab-closed",
  canceled_by_user: "user-canceled",
  replaced_with_devtools: "devtools",
};
const CHILD_CONTEXTS: ReadonlySet<string> = new Set(["iframe", "worker", "service_worker"]);

export interface SessionManager {
  attach(tabId: number): Promise<void>;
  detach(): Promise<void>;
  restore(): Promise<void>;
  /** Context of the session that reported an event; reads live children, which precede their events. */
  contextOf(sessionId?: string): ContextType;
  getState(): SessionState;
  /** Root plus recorded child sessions of the owned tab; empty when no tab is owned. */
  sessions(): Array<{ target: CdpTarget; type: string }>;
  onState(l: (s: SessionState) => void): () => void;
}

export interface SessionManagerDeps {
  cdp: Cdp;
  attachApi: AttachApi;
  store: SessionStore;
  tabs: TabInfo;
  tabEvents?: TabEvents;
  childSetupExtras?: ChildSetupExtras;
  canAttach?: () => boolean;
}

export function createSessionManager(deps: SessionManagerDeps): SessionManager {
  const { cdp, attachApi, store, tabs, tabEvents, childSetupExtras } = deps;
  const canAttach = deps.canAttach ?? (() => true);
  let state: SessionState = { kind: "detached" };
  let tabId: number | null = null;
  // Keyed by sessionId: contextOf runs for every captured request.
  let children = new Map<string, ChildTarget>();
  const listeners = new Set<(s: SessionState) => void>();
  // The running attach, so a repeated attach of the same tab joins it instead of attaching twice.
  let inflight: { id: number; promise: Promise<void> } | null = null;

  // The tab the debugger last lost on its own and why, so a discard or replace event that arrives
  // after the detach event can still explain it.
  let lost: { tabId: number; reason: DetachReason } | null = null;
  // Tabs reported discarded while owned: Chrome then detaches with a plain "target closed".
  const discarded = new Set<number>();

  // Every operation takes a new epoch; a continuation from an older epoch must not touch shared state.
  let epoch = 0;
  // Store writes run one at a time, so the value stored last is the one written last (a slow
  // attach save can't land after the detach that followed it).
  let writing: Promise<void> = Promise.resolve();

  function persist(rec: { tabId: number } | null): Promise<void> {
    const run = writing.then(() => store.save(rec));
    writing = run.catch(noop);
    return run;
  }

  /**
   * What a restarted worker should restore, per the newest operation. `tabId` is set as soon as an
   * operation starts; a newer attach that later fails writes null after this (writes are in order).
   */
  const current = (): { tabId: number } | null => (tabId === null ? null : { tabId });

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
    set({ kind: "attached", tabId: id, ...info, children: [...children.values()] });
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
      // An empty title/url is temporary: onDetach or restore() correct the state if the tab is gone.
      const info = (await tabs.get(id)) ?? { title: "", url: "" };
      if (gen !== epoch) throw new Stale();
      publishAttached(id, info);
      await persist({ tabId: id });
      if (gen !== epoch) {
        // Superseded while saving: make sure the newest operation's state is what stays stored.
        await persist(current()).catch(noop);
        return { status: "stale" };
      }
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
      children = new Map();
      await persist(null);
      if (gen !== epoch) return { status: "stale" };
      return { status: "failed", err };
    }
  }

  // After a service-worker restart the debugger session usually still exists.
  const attachOrAdopt = (id: number): Promise<void> =>
    attachApi.attach(id).catch((err: unknown) => {
      if (!/already attached/i.test(errorMessage(err))) throw err;
    });

  function attach(id: number): Promise<void> {
    if (!canAttach()) {
      return Promise.reject(
        new Error("Authorized testing acknowledgement required before attaching."),
      );
    }
    if (state.kind === "attached" && tabId === id) return Promise.resolve();
    if (state.kind === "attaching" && tabId === id && inflight?.id === id) return inflight.promise;
    const promise = runAttach(id);
    const mine = { id, promise };
    inflight = mine;
    const clear = (): void => {
      if (inflight === mine) inflight = null;
    };
    void promise.then(clear, clear);
    return promise;
  }

  async function runAttach(id: number): Promise<void> {
    const gen = ++epoch;
    const previous = tabId;
    lost = null;
    discarded.clear();
    tabId = id;
    children = new Map();
    set({ kind: "attaching", tabId: id });
    if (previous !== null && previous !== id) await releaseTab(previous);
    if (gen !== epoch) return;
    const result = await bringUp(id, gen, () => attachOrAdopt(id));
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
    lost = null;
    discarded.clear();
    const id = tabId;
    tabId = null;
    children = new Map();
    if (id !== null) await releaseTab(id);
    if (gen !== epoch) return;
    await persist(null).catch(noop);
    if (gen !== epoch) return;
    set({ kind: "detached", reason: "user" });
  }

  async function restore(): Promise<void> {
    if (!canAttach()) return;
    // Load first: an epoch taken with nothing to restore would strand an attach already in flight.
    const e0 = epoch;
    const rec = await store.load();
    // Any attach/detach during the load owns the state now; restoring would undo the user's choice.
    if (epoch !== e0 || !rec || state.kind !== "detached") return;
    const gen = ++epoch;
    const id = rec.tabId;
    tabId = id;
    children = new Map();
    set({ kind: "attaching", tabId: id });
    const result = await bringUp(id, gen, () => attachOrAdopt(id));
    if (result.status === "failed") set({ kind: "detached" });
  }

  const isOurTab = (target: CdpTarget): boolean =>
    tabId !== null && "tabId" in target && target.tabId === tabId;

  cdp.on("Target.attachedToTarget", (target, params) => {
    const { sessionId, targetInfo } = params;
    // Resume any waiting child even before we know our tab (e.g. an event that woke a restarted
    // service worker); every event from chrome.debugger belongs to our own session.
    if ("tabId" in target && (params.waitingForDebugger || isOurTab(target))) {
      // Extras (e.g. Fetch.enable) only for our own tab: a foreign child is resumed and left alone.
      const extras = isOurTab(target) ? childSetupExtras : undefined;
      void setupChild(cdp, target.tabId, sessionId, targetInfo.type, extras);
    }
    if (!isOurTab(target)) return;
    children.set(sessionId, { sessionId, type: targetInfo.type, url: targetInfo.url });
    if (state.kind === "attached" && tabId !== null) {
      publishAttached(tabId, { title: state.title, url: state.url });
    }
  });

  cdp.on("Target.detachedFromTarget", (target, params) => {
    if (!isOurTab(target) || tabId === null) return;
    children.delete(params.sessionId);
    if (state.kind === "attached") publishAttached(tabId, { title: state.title, url: state.url });
  });

  cdp.onDetach((target, detachReason) => {
    // A child-scoped detach must never drop the root session.
    if (target.sessionId || !isOurTab(target) || tabId === null) return;
    epoch++;
    const gone = tabId;
    const reason = discarded.delete(gone)
      ? "discarded"
      : (DETACH_REASONS[detachReason] ?? "unknown");
    lost = { tabId: gone, reason };
    tabId = null;
    children = new Map();
    set({ kind: "detached", reason, ...(keepsTab(reason) && { tabId: gone }) });
    persist(null).catch(noop);
  });

  // The user's own choices (banner dismissed, DevTools opened) and a discard are not undone by
  // re-attaching; they get a manual Reattach button instead.
  const keepsTab = (reason: DetachReason): boolean =>
    reason === "user-canceled" || reason === "devtools" || reason === "discarded";

  tabEvents?.onDiscarded((id) => {
    if (id === tabId) {
      discarded.add(id);
    } else if (lost?.tabId === id && lost.reason === "tab-closed" && state.kind === "detached") {
      lost = { tabId: id, reason: "discarded" };
      set({ kind: "detached", reason: "discarded", tabId: id });
    }
  });

  /** Follows a tab the browser swapped for another id, unless the new one is a discarded shell. */
  async function follow(added: number): Promise<void> {
    const gen = ++epoch;
    tabId = null;
    children = new Map();
    discarded.clear();
    // A discard swaps the id too: attaching to the discarded tab would stall or reload it.
    const dormant = await tabEvents?.isDiscarded(added).catch(() => false);
    if (gen !== epoch) return;
    if (dormant) {
      lost = { tabId: added, reason: "discarded" };
      set({ kind: "detached", reason: "discarded", tabId: added });
      await persist(null).catch(noop);
      return;
    }
    await attach(added).catch(noop);
  }

  tabEvents?.onReplaced((added, removed) => {
    // The debugger session did not move with the tab; attach again to the id that replaced it.
    const ownedNow = removed === tabId;
    const justLost =
      lost?.tabId === removed &&
      state.kind === "detached" &&
      tabId === null &&
      (lost.reason === "tab-closed" || lost.reason === "unknown");
    if (!ownedNow && !justLost) return;
    lost = null;
    void follow(added);
  });

  return {
    attach,
    detach,
    restore,
    contextOf(sessionId) {
      if (sessionId === undefined) return "page";
      const type = children.get(sessionId)?.type;
      return type !== undefined && CHILD_CONTEXTS.has(type) ? (type as ContextType) : "other";
    },
    getState: () => state,
    sessions() {
      if (tabId === null) return [];
      const id = tabId;
      return [
        { target: { tabId: id }, type: "page" },
        ...[...children.values()].map((c) => ({
          target: { tabId: id, sessionId: c.sessionId },
          type: c.type,
        })),
      ];
    },
    onState(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
