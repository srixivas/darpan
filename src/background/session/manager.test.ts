import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCdp, type CdpTarget, type DebuggerApi } from "./cdp";
import { createSessionManager } from "./manager";
import type { AttachApi, SessionState, SessionStore, TabEvents, TabInfo } from "./state";

type Sent = { target: CdpTarget; method: string; params?: object };
type Handler = (target: CdpTarget, method: string, params?: unknown) => void;

type Extras = Parameters<typeof createSessionManager>[0]["childSetupExtras"];

function harness(opts: { timeoutMs?: number; extras?: Extras; canAttach?: () => boolean } = {}) {
  const sent: Sent[] = [];
  const handlers = new Set<Handler>();
  const detaches = new Set<(t: CdpTarget, r: string) => void>();
  let respond: (s: Sent) => Promise<unknown> = () => Promise.resolve({});
  const api: DebuggerApi = {
    sendCommand: (target, method, params) => {
      const s: Sent = params ? { target, method, params } : { target, method };
      sent.push(s);
      return respond(s);
    },
    onEvent: (l) => (handlers.add(l), () => handlers.delete(l)),
    onDetach: (l) => (detaches.add(l), () => detaches.delete(l)),
  };
  const attachApi: AttachApi = {
    attach: vi.fn(() => Promise.resolve()),
    detach: vi.fn(() => Promise.resolve()),
  };
  const store: SessionStore = {
    load: vi.fn(() => Promise.resolve(null)),
    save: vi.fn(() => Promise.resolve()),
  };
  const tabs: TabInfo = {
    get: vi.fn((id: number) =>
      Promise.resolve({ title: `Tab ${id}`, url: `https://example.com/${id}` }),
    ),
  };
  const dormant = new Set<number>();
  const replaced = new Set<(added: number, removed: number) => void>();
  const discarded = new Set<(tabId: number) => void>();
  const tabEvents: TabEvents = {
    onReplaced: (l) => (replaced.add(l), () => replaced.delete(l)),
    onDiscarded: (l) => (discarded.add(l), () => discarded.delete(l)),
    isDiscarded: (id) => Promise.resolve(dormant.has(id)),
  };
  const manager = createSessionManager({
    cdp: createCdp(api, opts),
    attachApi,
    store,
    tabs,
    tabEvents,
    ...(opts.extras && { childSetupExtras: opts.extras }),
    ...(opts.canAttach && { canAttach: opts.canAttach }),
  });
  return {
    sent,
    attachApi,
    store,
    tabs,
    manager,
    setRespond: (r: typeof respond) => (respond = r),
    emit: (target: CdpTarget, method: string, params?: unknown) =>
      handlers.forEach((h) => h(target, method, params)),
    markDormant: (id: number) => dormant.add(id),
    emitReplaced: (added: number, removed: number) => replaced.forEach((h) => h(added, removed)),
    emitDiscarded: (tabId: number) => discarded.forEach((h) => h(tabId)),
    emitDetach: (target: CdpTarget, reason = "target_closed") =>
      detaches.forEach((h) => h(target, reason)),
  };
}

const info = (type: string, url = "https://example.com/c") => ({
  targetInfo: { targetId: "t", type, url, attached: true },
  sessionId: "S1",
  waitingForDebugger: true,
});
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const methods = (sent: Sent[]) => sent.map((s) => s.method);

describe("attach", () => {
  it("runs the exact sequence and reaches attached", async () => {
    const h = harness();
    const states: SessionState[] = [];
    h.manager.onState((s) => states.push(s));
    await h.manager.attach(1);
    expect(h.attachApi.attach).toHaveBeenCalledWith(1);
    expect(h.sent).toEqual([
      { target: { tabId: 1 }, method: "Network.enable" },
      {
        target: { tabId: 1 },
        method: "Target.setAutoAttach",
        params: { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
      },
    ]);
    expect(states.map((s) => s.kind)).toEqual(["attaching", "attached"]);
    expect(h.manager.getState()).toEqual({
      kind: "attached",
      tabId: 1,
      title: "Tab 1",
      url: "https://example.com/1",
      children: [],
    });
    expect(h.store.save).toHaveBeenCalledWith({ tabId: 1 });
  });

  it("never sends Runtime.enable", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("iframe"));
    await flush();
    expect(methods(h.sent)).not.toContain("Runtime.enable");
  });

  it("maps restricted-page errors to detached/restricted", async () => {
    const h = harness();
    vi.mocked(h.attachApi.attach).mockRejectedValue(new Error("Cannot access a chrome:// URL"));
    await h.manager.attach(1);
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "restricted" });
  });

  it("maps other errors to error state", async () => {
    const h = harness();
    vi.mocked(h.attachApi.attach).mockRejectedValue(new Error("boom"));
    await h.manager.attach(4);
    expect(h.manager.getState()).toEqual({ kind: "error", tabId: 4, message: "boom" });
  });

  it("surfaces command timeouts as error and releases the tab", async () => {
    vi.useFakeTimers();
    try {
      const h = harness({ timeoutMs: 100 });
      h.setRespond(() => new Promise(() => {}));
      const p = h.manager.attach(1);
      await vi.advanceTimersByTimeAsync(100);
      await p;
      const s = h.manager.getState();
      expect(s.kind).toBe("error");
      expect(s.kind === "error" && s.message).toMatch(/Network\.enable.*timed out/);
      expect(h.attachApi.detach).toHaveBeenCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("detaches the old tab first when switching", async () => {
    const h = harness();
    await h.manager.attach(1);
    await h.manager.attach(2);
    expect(h.attachApi.detach).toHaveBeenCalledWith(1);
    expect(vi.mocked(h.attachApi.detach).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(h.attachApi.attach).mock.invocationCallOrder[1] as number,
    );
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 2 });
    expect(h.store.save).toHaveBeenLastCalledWith({ tabId: 2 });
  });
});

describe("child targets", () => {
  let h: ReturnType<typeof harness>;
  beforeEach(async () => {
    h = harness();
    await h.manager.attach(1);
    h.sent.length = 0;
  });

  it("sends all three commands before any resolves", async () => {
    const pending: Array<() => void> = [];
    h.setRespond(() => new Promise((r) => pending.push(() => r({}))));
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("service_worker"));
    await flush();
    expect(h.sent.map((s) => [s.target, s.method])).toEqual(
      expect.arrayContaining([
        [{ tabId: 1, sessionId: "S1" }, "Network.enable"],
        [{ tabId: 1, sessionId: "S1" }, "Target.setAutoAttach"],
        [{ tabId: 1, sessionId: "S1" }, "Runtime.runIfWaitingForDebugger"],
      ]),
    );
    expect(h.sent).toHaveLength(3);
    expect(pending).toHaveLength(3);
    pending.forEach((r) => r());
  });

  it.each(["iframe", "worker"])("fully sets up %s children", async (type) => {
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info(type));
    await flush();
    expect(methods(h.sent).sort()).toEqual(
      ["Network.enable", "Runtime.runIfWaitingForDebugger", "Target.setAutoAttach"].sort(),
    );
  });

  it("only resumes unknown child types", async () => {
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("shared_worker"));
    await flush();
    expect(methods(h.sent)).toEqual(["Runtime.runIfWaitingForDebugger"]);
  });

  it("a failing child does not break the root", async () => {
    h.setRespond(() => Promise.reject(new Error("gone")));
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("iframe"));
    await flush();
    expect(h.manager.getState().kind).toBe("attached");
  });

  it("records children, handles nesting, and removes on detachedFromTarget", async () => {
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("iframe", "https://example.com/f"));
    h.emit({ tabId: 1, sessionId: "S1" }, "Target.attachedToTarget", {
      ...info("worker"),
      sessionId: "S2",
    });
    await flush();
    const s = h.manager.getState();
    expect(s.kind === "attached" && s.children.map((c) => c.sessionId)).toEqual(["S1", "S2"]);
    h.emit({ tabId: 1 }, "Target.detachedFromTarget", { sessionId: "S1" });
    const s2 = h.manager.getState();
    expect(s2.kind === "attached" && s2.children.map((c) => c.sessionId)).toEqual(["S2"]);
  });

  it("ignores events from other tabs", async () => {
    h.emit({ tabId: 9 }, "Target.attachedToTarget", {
      ...info("iframe"),
      waitingForDebugger: false,
    });
    await flush();
    expect(h.sent).toHaveLength(0);
  });

  it("resumes but does not record or publish a waiting child from a foreign tab", async () => {
    h.emit({ tabId: 9 }, "Target.attachedToTarget", info("iframe"));
    await flush();
    expect(methods(h.sent)).toContain("Runtime.runIfWaitingForDebugger");
    const s = h.manager.getState();
    expect(s.kind === "attached" && s.children).toEqual([]);
    expect(h.manager.contextOf("S1")).toBe("other");
  });
});

describe("contextOf", () => {
  it("maps sessions to contexts from the live children list", async () => {
    const h = harness();
    await h.manager.attach(1);
    expect(h.manager.contextOf()).toBe("page");
    expect(h.manager.contextOf("nope")).toBe("other");
    for (const [sid, type] of [
      ["A", "iframe"],
      ["B", "worker"],
      ["C", "service_worker"],
      ["D", "shared_worker"],
    ] as const) {
      h.emit({ tabId: 1 }, "Target.attachedToTarget", { ...info(type), sessionId: sid });
    }
    expect(["A", "B", "C", "D"].map((s) => h.manager.contextOf(s))).toEqual([
      "iframe",
      "worker",
      "service_worker",
      "other",
    ]);
    h.emit({ tabId: 1 }, "Target.detachedFromTarget", { sessionId: "A" });
    expect(h.manager.contextOf("A")).toBe("other");
  });
});

describe("detach", () => {
  it("tab closed via onDetach", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitDetach({ tabId: 1 });
    await flush();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "tab-closed" });
    expect(h.store.save).toHaveBeenLastCalledWith(null);
  });

  it.each([
    ["target_closed", "tab-closed"],
    ["canceled_by_user", "user-canceled"],
    ["replaced_with_devtools", "devtools"],
    ["something_new", "unknown"],
  ])("maps the debugger reason %s to %s", async (reason, expected) => {
    const h = harness();
    await h.manager.attach(1);
    h.emitDetach({ tabId: 1 }, reason);
    await flush();
    expect(h.manager.getState()).toMatchObject({ kind: "detached", reason: expected });
  });

  it.each(["canceled_by_user", "replaced_with_devtools"])(
    "keeps the tab for a manual reattach and never re-attaches after %s",
    async (reason) => {
      const h = harness();
      await h.manager.attach(1);
      h.emitDetach({ tabId: 1 }, reason);
      expect(h.manager.getState()).toMatchObject({ kind: "detached", tabId: 1 });
      h.emitReplaced(5, 1);
      await flush();
      expect(h.manager.getState()).toMatchObject({ kind: "detached", tabId: 1 });
      expect(h.attachApi.attach).toHaveBeenCalledTimes(1);
    },
  );

  it("a discard as Chrome reports it (new id, replace first) ends as discarded with the new id", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.markDormant(5);
    h.emitReplaced(5, 1);
    h.emitDetach({ tabId: 1 });
    h.emitDiscarded(5);
    await flush();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "discarded", tabId: 5 });
    expect(h.attachApi.attach).toHaveBeenCalledTimes(1);
    expect(h.store.save).toHaveBeenLastCalledWith(null);
  });

  it("a discard whose detach comes first still ends as discarded", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.markDormant(5);
    h.emitDetach({ tabId: 1 });
    h.emitReplaced(5, 1);
    await flush();
    expect(h.manager.getState()).toMatchObject({ kind: "detached" });
    expect(h.attachApi.attach).toHaveBeenCalledTimes(1);
  });

  it("reports a discarded tab whose detach came after the discard", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitDiscarded(1);
    h.emitDetach({ tabId: 1 });
    await flush();
    expect(h.manager.getState()).toMatchObject({ kind: "detached", reason: "discarded" });
  });

  it("corrects tab-closed to discarded when the discard event comes second", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitDetach({ tabId: 1 });
    h.emitDiscarded(1);
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "discarded", tabId: 1 });
  });

  it("does not mark an unrelated discard", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitDiscarded(2);
    expect(h.manager.getState().kind).toBe("attached");
    h.emitDetach({ tabId: 1 });
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "tab-closed" });
  });

  it("re-attaches to the new tab id when the attached tab is replaced", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitReplaced(5, 1);
    await flush();
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 5 });
    h.emitDetach({ tabId: 1 });
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 5 });
    expect(h.attachApi.attach).toHaveBeenCalledTimes(2);
  });

  it("re-attaches when the replace event follows the detach", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitDetach({ tabId: 1 });
    h.emitReplaced(5, 1);
    await flush();
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 5 });
  });

  it("ignores the replacement of a tab it does not own", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitReplaced(5, 2);
    await flush();
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 1 });
    expect(h.attachApi.attach).toHaveBeenCalledTimes(1);
  });

  it("does not re-attach after a user detach of the replaced tab id", async () => {
    const h = harness();
    await h.manager.attach(1);
    await h.manager.detach();
    h.emitReplaced(5, 1);
    await flush();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "user" });
  });

  it("ignores onDetach for other tabs", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitDetach({ tabId: 2 });
    expect(h.manager.getState().kind).toBe("attached");
  });

  it("ignores child-scoped onDetach", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.emitDetach({ tabId: 1, sessionId: "S1" });
    expect(h.manager.getState().kind).toBe("attached");
  });

  it("does not leak a rejection when clearing the store on onDetach", async () => {
    const h = harness();
    await h.manager.attach(1);
    vi.mocked(h.store.save).mockRejectedValue(new Error("quota"));
    h.emitDetach({ tabId: 1 });
    await flush();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "tab-closed" });
  });

  it("publishes detached even if store.save rejects", async () => {
    const h = harness();
    await h.manager.attach(1);
    vi.mocked(h.store.save).mockRejectedValue(new Error("quota"));
    await h.manager.detach();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "user" });
  });

  it("user detach sets state itself", async () => {
    const h = harness();
    await h.manager.attach(1);
    await h.manager.detach();
    expect(h.attachApi.detach).toHaveBeenCalledWith(1);
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "user" });
    expect(h.store.save).toHaveBeenLastCalledWith(null);
  });

  it("tolerates not-attached errors", async () => {
    const h = harness();
    await h.manager.attach(1);
    vi.mocked(h.attachApi.detach).mockRejectedValue(new Error("Debugger is not attached"));
    await h.manager.detach();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "user" });
  });
});

describe("restore", () => {
  it("does nothing without a record", async () => {
    const h = harness();
    await h.manager.restore();
    expect(h.manager.getState()).toEqual({ kind: "detached" });
    expect(h.sent).toHaveLength(0);
  });

  it("re-enables on the root, treating already-attached as success", async () => {
    const h = harness();
    vi.mocked(h.store.load).mockResolvedValue({ tabId: 3 });
    vi.mocked(h.attachApi.attach).mockRejectedValue(
      new Error("Another debugger is already attached"),
    );
    await h.manager.restore();
    expect(methods(h.sent)).toEqual(["Network.enable", "Target.setAutoAttach"]);
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 3 });
  });

  it("does not re-attach a tab the user detached while the store was loading", async () => {
    const h = harness();
    let release!: (rec: { tabId: number }) => void;
    vi.mocked(h.store.load).mockImplementation(() => new Promise((r) => (release = r)));
    const restoring = h.manager.restore();
    await h.manager.detach();
    release({ tabId: 3 });
    await restoring;
    expect(h.attachApi.attach).not.toHaveBeenCalled();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "user" });
  });

  it("goes detached and clears the store on failure", async () => {
    const h = harness();
    vi.mocked(h.store.load).mockResolvedValue({ tabId: 3 });
    h.setRespond(() => Promise.reject(new Error("No tab with given id")));
    await h.manager.restore();
    expect(h.manager.getState().kind).toBe("detached");
    expect(h.store.save).toHaveBeenLastCalledWith(null);
  });
});

const deferred = () => {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
};

describe("concurrency", () => {
  it("attach(2) during attach(1) leaves only tab 2 attached", async () => {
    const h = harness();
    const gate = deferred();
    vi.mocked(h.attachApi.attach).mockImplementationOnce(() => gate.promise);
    const p1 = h.manager.attach(1);
    const p2 = h.manager.attach(2);
    gate.resolve();
    await Promise.all([p1, p2]);
    expect(h.attachApi.detach).toHaveBeenCalledWith(1);
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 2 });
    expect(h.store.save).toHaveBeenLastCalledWith({ tabId: 2 });
    expect(vi.mocked(h.store.save).mock.calls).not.toContainEqual([{ tabId: 1 }]);
  });

  it("detach() while attaching releases the tab and keeps the store empty", async () => {
    const h = harness();
    const gate = deferred();
    vi.mocked(h.attachApi.attach).mockImplementationOnce(() => gate.promise);
    const p1 = h.manager.attach(1);
    const p2 = h.manager.detach();
    gate.resolve();
    await Promise.all([p1, p2]);
    expect(h.attachApi.detach).toHaveBeenCalledWith(1);
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "user" });
    expect(h.store.save).toHaveBeenLastCalledWith(null);
  });

  it("enableRoot failing after a user detach does not overwrite detached", async () => {
    const h = harness();
    const gate = deferred();
    h.setRespond(() => gate.promise.then(() => Promise.reject(new Error("late failure"))));
    const p1 = h.manager.attach(1);
    await flush();
    await h.manager.detach();
    gate.resolve();
    await p1;
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "user" });
    expect(h.store.save).toHaveBeenLastCalledWith(null);
  });

  it("onDetach during attaching wins over the late attach", async () => {
    const h = harness();
    const gate = deferred();
    vi.mocked(h.attachApi.attach).mockImplementationOnce(() => gate.promise);
    const p1 = h.manager.attach(1);
    h.emitDetach({ tabId: 1 });
    gate.resolve();
    await p1;
    await flush();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "tab-closed" });
    expect(h.store.save).toHaveBeenLastCalledWith(null);
  });

  it("attach failure clears the store", async () => {
    const h = harness();
    vi.mocked(h.attachApi.attach).mockRejectedValue(new Error("boom"));
    await h.manager.attach(1);
    expect(h.store.save).toHaveBeenLastCalledWith(null);
  });

  it("attach(1) while attach(1) is in flight joins it", async () => {
    const h = harness();
    const gate = deferred();
    vi.mocked(h.attachApi.attach).mockImplementationOnce(() => gate.promise);
    const p1 = h.manager.attach(1);
    const p2 = h.manager.attach(1);
    gate.resolve();
    await Promise.all([p1, p2]);
    expect(h.attachApi.attach).toHaveBeenCalledTimes(1);
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 1 });
  });

  it("attach treats already-attached as success", async () => {
    const h = harness();
    vi.mocked(h.attachApi.attach).mockRejectedValue(
      new Error("Another debugger is already attached"),
    );
    await h.manager.attach(1);
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 1 });
  });

  it("an empty-store restore() does not strand an attach in flight", async () => {
    const h = harness();
    const gate = deferred();
    vi.mocked(h.attachApi.attach).mockImplementationOnce(() => gate.promise);
    const p1 = h.manager.attach(1);
    await h.manager.restore();
    gate.resolve();
    await p1;
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 1 });
  });

  it("attaching the same tab again is a no-op", async () => {
    const h = harness();
    await h.manager.attach(1);
    await h.manager.attach(1);
    expect(h.attachApi.attach).toHaveBeenCalledTimes(1);
    expect(h.attachApi.detach).not.toHaveBeenCalled();
  });

  it("a throwing listener does not block child resume", async () => {
    const h = harness();
    await h.manager.attach(1);
    h.manager.onState(() => {
      throw new Error("ui bug");
    });
    h.sent.length = 0;
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("iframe"));
    await flush();
    expect(methods(h.sent)).toContain("Runtime.runIfWaitingForDebugger");
  });

  it("resumes a waiting child that arrives before restore() resolves", async () => {
    const h = harness();
    const gate = deferred();
    vi.mocked(h.store.load).mockImplementation(() => gate.promise.then(() => ({ tabId: 3 })));
    const p = h.manager.restore();
    h.emit({ tabId: 3 }, "Target.attachedToTarget", info("service_worker"));
    await flush();
    expect(methods(h.sent)).toContain("Runtime.runIfWaitingForDebugger");
    gate.resolve();
    await p;
  });

  it("restore failure releases the debugger it attached", async () => {
    const h = harness();
    vi.mocked(h.store.load).mockResolvedValue({ tabId: 3 });
    h.setRespond(() => Promise.reject(new Error("nope")));
    await h.manager.restore();
    expect(h.attachApi.detach).toHaveBeenCalledWith(3);
  });
});

describe("child setup extras", () => {
  const fetchEnable: Extras = (child) =>
    child.type === "iframe" ? [{ method: "Fetch.enable", params: { patterns: [] } }] : [];

  it("sends extras concurrently with the child setup, resume first", async () => {
    const extras = vi.fn(fetchEnable);
    const h = harness({ extras });
    await h.manager.attach(1);
    h.sent.length = 0;
    const pending: Array<() => void> = [];
    h.setRespond(() => new Promise((r) => pending.push(() => r({}))));
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("iframe"));
    await flush();
    expect(extras).toHaveBeenCalledWith({ sessionId: "S1", type: "iframe" });
    expect(methods(h.sent)[0]).toBe("Runtime.runIfWaitingForDebugger");
    expect(h.sent).toContainEqual({
      target: { tabId: 1, sessionId: "S1" },
      method: "Fetch.enable",
      params: { patterns: [] },
    });
    expect(pending).toHaveLength(4);
    pending.forEach((r) => r());
  });

  it("a failing or throwing extra never blocks the resume", async () => {
    const h = harness({
      extras: () => {
        throw new Error("boom");
      },
    });
    await h.manager.attach(1);
    h.sent.length = 0;
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("iframe"));
    await flush();
    expect(methods(h.sent)).toContain("Runtime.runIfWaitingForDebugger");

    const h2 = harness({ extras: fetchEnable });
    await h2.manager.attach(1);
    h2.setRespond((s) =>
      s.method === "Fetch.enable" ? Promise.reject(new Error("nope")) : Promise.resolve({}),
    );
    h2.emit({ tabId: 1 }, "Target.attachedToTarget", info("iframe"));
    await flush();
    expect(h2.manager.getState().kind).toBe("attached");
  });

  it("never asks for extras for a waiting child of a foreign tab", async () => {
    const extras = vi.fn(fetchEnable);
    const h = harness({ extras });
    await h.manager.attach(1);
    h.sent.length = 0;
    h.emit({ tabId: 9 }, "Target.attachedToTarget", info("iframe"));
    await flush();
    expect(extras).not.toHaveBeenCalled();
    expect(methods(h.sent)).toContain("Runtime.runIfWaitingForDebugger");
    expect(methods(h.sent)).not.toContain("Fetch.enable");
  });

  it("asks for extras for unknown child types too", async () => {
    const extras = vi.fn(() => []);
    const h = harness({ extras });
    await h.manager.attach(1);
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("shared_worker"));
    await flush();
    expect(extras).toHaveBeenCalledWith({ sessionId: "S1", type: "shared_worker" });
  });
});

describe("sessions", () => {
  it("lists the root and recorded children of the attached tab", async () => {
    const h = harness();
    expect(h.manager.sessions()).toEqual([]);
    await h.manager.attach(1);
    h.emit({ tabId: 1 }, "Target.attachedToTarget", info("iframe"));
    h.emit({ tabId: 1 }, "Target.attachedToTarget", { ...info("worker"), sessionId: "S2" });
    expect(h.manager.sessions()).toEqual([
      { target: { tabId: 1 }, type: "page" },
      { target: { tabId: 1, sessionId: "S1" }, type: "iframe" },
      { target: { tabId: 1, sessionId: "S2" }, type: "worker" },
    ]);
    await h.manager.detach();
    expect(h.manager.sessions()).toEqual([]);
  });
});

describe("listeners", () => {
  it("unsubscribe stops notifications", async () => {
    const h = harness();
    const l = vi.fn();
    const off = h.manager.onState(l);
    off();
    await h.manager.attach(1);
    expect(l).not.toHaveBeenCalled();
  });
});

afterEach(() => vi.useRealTimers());

describe("store writes", () => {
  /** A store whose value changes when a save lands; the attach save is held until released. */
  function slowStore(h: ReturnType<typeof harness>) {
    let stored: { tabId: number } | null = null;
    const gate = deferred();
    vi.mocked(h.store.save).mockImplementation(async (rec) => {
      if (rec !== null) await gate.promise;
      stored = rec;
    });
    return { gate, stored: () => stored };
  }

  it("a late attach save cannot outlive a detach that followed it", async () => {
    const h = harness();
    const s = slowStore(h);
    const attaching = h.manager.attach(1);
    // Reach the attach save, then detach while it is still in flight.
    await vi.waitFor(() => expect(h.store.save).toHaveBeenCalledWith({ tabId: 1 }));
    const detaching = h.manager.detach();
    await flush();
    s.gate.resolve();
    await Promise.all([attaching, detaching]);
    await flush();
    expect(h.manager.getState()).toEqual({ kind: "detached", reason: "user" });
    expect(s.stored()).toBeNull();
  });

  it("a late attach save cannot outlive a tab close that followed it", async () => {
    const h = harness();
    const s = slowStore(h);
    const attaching = h.manager.attach(1);
    await vi.waitFor(() => expect(h.store.save).toHaveBeenCalledWith({ tabId: 1 }));
    h.emitDetach({ tabId: 1 });
    await flush();
    s.gate.resolve();
    await attaching;
    await flush();
    expect(s.stored()).toBeNull();
  });

  it("writes land in the order they were made", async () => {
    const h = harness();
    const landed: Array<{ tabId: number } | null> = [];
    const gates = [deferred(), deferred()];
    let call = 0;
    vi.mocked(h.store.save).mockImplementation(async (rec) => {
      const gate = gates[call++];
      if (gate) await gate.promise;
      landed.push(rec);
    });
    const a1 = h.manager.attach(1);
    await vi.waitFor(() => expect(call).toBe(1));
    const a2 = h.manager.attach(2);
    // The second write is not started while the first is in flight.
    await flush();
    expect(call).toBe(1);
    gates[1]?.resolve();
    gates[0]?.resolve();
    await Promise.all([a1, a2]);
    await vi.waitFor(() => expect(landed.at(-1)).toEqual({ tabId: 2 }));
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 2 });
  });
});

describe("canAttach gate", () => {
  it("refuses attach without changing state or calling debugger.attach when canAttach is false", async () => {
    let allowed = false;
    const h = harness({ canAttach: () => allowed });
    const states: SessionState[] = [];
    h.manager.onState((s) => states.push(s));

    await expect(h.manager.attach(1)).rejects.toThrow(
      "Authorized testing acknowledgement required before attaching.",
    );
    expect(states).toEqual([]);
    expect(h.manager.getState()).toEqual({ kind: "detached" });
    expect(h.attachApi.attach).not.toHaveBeenCalled();

    allowed = true;
    await h.manager.attach(1);
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 1 });
    expect(h.attachApi.attach).toHaveBeenCalledWith(1);
  });

  it("refuses restore when canAttach is false and restores when true", async () => {
    let allowed = false;
    const h = harness({ canAttach: () => allowed });
    vi.mocked(h.store.load).mockResolvedValue({ tabId: 3 });

    await h.manager.restore();
    expect(h.manager.getState()).toEqual({ kind: "detached" });
    expect(h.attachApi.attach).not.toHaveBeenCalled();
    expect(h.store.load).not.toHaveBeenCalled();

    allowed = true;
    await h.manager.restore();
    expect(h.manager.getState()).toMatchObject({ kind: "attached", tabId: 3 });
    expect(h.attachApi.attach).toHaveBeenCalledWith(3);
  });
});
