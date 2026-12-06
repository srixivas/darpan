import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUiPortHub, RELEASE_GRACE_MS, type PortLike } from "./ui-port";
import { toSummary, type HistoryEntry } from "./capture/types";
import type { SessionState } from "./session/state";
import type { BgToUi } from "../shared/messages";
import type { IconAction, RepeaterResultDto, ResponseMode } from "../shared/dto";
import { DEFAULT_SCOPE } from "../shared/filter/scope";
import type { InterceptState, PausedItem } from "./intercept/types";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const UI = `chrome-extension://${ID}/src/ui/`;

const mkEntry = (id: number, status = 0): HistoryEntry => ({
  id,
  requestId: `r${id}`,
  tabId: 1,
  tabEpoch: 1,
  contextType: "page",
  resourceType: "XHR",
  startedAt: 1,
  request: { method: "GET", url: `https://example.com/${id}`, httpVersion: "h2", headers: [] },
  ...(status ? { response: { status, statusText: "", httpVersion: "h2", headers: [] } } : {}),
  state: status ? "complete" : "pending",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
});

const withBody = (id: number, body: { base64: string; unavailable: string }): HistoryEntry => {
  const e = mkEntry(id, 200);
  return e.response ? { ...e, response: { ...e.response, body } } : e;
};

const paused = (id: string): PausedItem => ({
  id,
  stage: "request",
  fetchRequestId: id,
  target: { tabId: 1 },
  request: { method: "GET", url: "https://example.com/p", httpVersion: "HTTP/1.1", headers: [] },
  resourceType: "Fetch",
  pausedAt: 5,
});

const OFF: InterceptState = {
  requests: false,
  requestsPhase: "off",
  seq: 0,
  uncovered: 0,
  responses: false,
  responseMode: "off",
  scope: DEFAULT_SCOPE,
  overflow: 0,
};
const emptyIntercept = { v: 1, state: OFF, queue: [] };

function setup(opts: { dashboardOpen?: () => Promise<boolean> } = {}) {
  let onConnect!: (p: PortLike) => void;
  let stateL!: (s: SessionState) => void;
  let changeL!: (c: HistoryEntry[]) => void;
  let state: SessionState = { kind: "detached" };
  const store = new Map<number, HistoryEntry>();
  const manager = {
    attach: vi.fn((id: number) => Promise.resolve(void id)),
    detach: vi.fn(() => Promise.resolve()),
    getState: () => state,
    onState: (l: (s: SessionState) => void) => ((stateL = l), () => undefined),
  };
  const collector = {
    entries: () => [...store.values()],
    get: (id: number) => store.get(id),
    onChange: (l: (c: HistoryEntry[]) => void) => ((changeL = l), () => undefined),
    clear: vi.fn(() => store.clear()),
    loadBody: vi.fn((id: number) => {
      const e = store.get(id);
      if (e?.response)
        store.set(id, { ...e, response: { ...e.response, body: { base64: "b2s=" } } });
      return Promise.resolve();
    }),
  };
  let interceptState: InterceptState = OFF;
  let queue: PausedItem[] = [];
  let queueFails = false;
  let interceptL!: () => void;
  const log = vi.fn();
  const result = (id: string) => ({ id, ok: true, warnings: [] });
  const intercept = {
    getState: () => interceptState,
    queue: () => {
      if (queueFails) throw new Error("bad item");
      return queue;
    },
    onChange: (l: () => void) => ((interceptL = l), () => undefined),
    setEnabled: vi.fn((on: boolean) => Promise.resolve(void on)),
    setResponses: vi.fn((on: boolean, mode?: ResponseMode) => Promise.resolve(void (on && mode))),
    setScope: vi.fn(() => Promise.resolve()),
    forward: vi.fn((id: string) => Promise.resolve(result(id))),
    drop: vi.fn((id: string) => Promise.resolve(result(id))),
    loadBody: vi.fn((): Promise<string | undefined> => Promise.resolve(undefined)),
    forwardMany: vi.fn((ids: string[]) => Promise.resolve(ids.map(result))),
    dropMany: vi.fn((ids: string[]) => Promise.resolve(ids.map(result))),
    forwardAll: vi.fn(() => Promise.resolve()),
    uiConnected: vi.fn(),
    uiDisconnected: vi.fn(() => Promise.resolve()),
    setDraft: vi.fn(),
    hasDraft: vi.fn((id: string) => id === "root:2"),
    forgetDrafts: vi.fn(),
    dismissNotice: vi.fn(),
    dismissResumeBanner: vi.fn(),
  };
  let iconAction: IconAction = "popup";
  let responsibleUseAcked = false;
  const ui = {
    get: () => ({ iconAction, responsibleUseAcked }),
    setIconAction: vi.fn((mode: IconAction) => Promise.resolve(void (iconAction = mode))),
    acceptResponsibleUse: vi.fn(() => Promise.resolve(void (responsibleUseAcked = true))),
  };
  const repeaterResult: RepeaterResultDto = {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [{ name: "Content-Type", value: "text/plain" }],
    body: { base64: "b2s=" },
    timings: { sentAt: 100, ms: 5 },
    size: 2,
    warnings: [],
  };
  const repeater = {
    send: vi.fn(() => Promise.resolve(repeaterResult)),
  };
  createUiPortHub({
    ports: { onConnect: (l) => (onConnect = l) },
    extensionId: ID,
    uiBaseUrl: UI,
    version: () => "9.9.9",
    manager,
    collector,
    intercept,
    repeater,
    ui,
    log,
    ...opts,
  });

  function connect(opts: { name?: string; url?: string; id?: string } = {}) {
    const sent: BgToUi[] = [];
    let msg!: (m: unknown) => void;
    let disc!: () => void;
    const port: PortLike = {
      name: opts.name ?? "darpan-ui",
      sender: { id: opts.id ?? ID, url: opts.url ?? `${UI}index.html` },
      postMessage: (m) => void sent.push(m),
      disconnect: vi.fn(),
      onMessage: { addListener: (l) => (msg = l) },
      onDisconnect: { addListener: (l) => (disc = l) },
    };
    onConnect(port);
    return { port, sent, send: (m: unknown) => msg(m), drop: () => disc() };
  }
  return {
    connect,
    ui,
    manager,
    collector,
    intercept,
    repeater,
    repeaterResult,
    log,
    failQueue: () => (queueFails = true),
    store,
    queue: () => queue,
    fireIntercept: () => interceptL(),
    setIntercept: (st: InterceptState, q: PausedItem[]) => {
      interceptState = st;
      queue = q;
      interceptL();
    },
    setState: (s: SessionState) => ((state = s), stateL(s)),
    change: (c: HistoryEntry[]) => {
      for (const e of c) store.set(e.id, e);
      changeL(c);
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("trust", () => {
  it.each([
    { name: "other" },
    { id: "evil" },
    { url: `chrome-extension://${ID}/src/ui-evil/index.html` },
  ])("disconnects an untrusted port %j", (opts) => {
    const h = setup();
    const c = h.connect(opts);
    expect(c.port.disconnect).toHaveBeenCalled();
    h.setState({ kind: "attaching", tabId: 2 });
    expect(c.sent).toEqual([]);
  });
});

describe("requests", () => {
  it("answers ping with the version", () => {
    const c = setup().connect();
    c.send({ type: "ping" });
    expect(c.sent).toEqual([{ type: "pong", version: "9.9.9" }]);
  });
  it("ignores malformed messages", () => {
    const c = setup().connect();
    c.send({ type: "attach", tabId: "x" });
    expect(c.sent).toEqual([]);
  });
  it("forwards attach and detach to the manager", () => {
    const h = setup();
    const c = h.connect();
    c.send({ type: "attach", tabId: 4 });
    c.send({ type: "detach" });
    expect(h.manager.attach).toHaveBeenCalledWith(4);
    expect(h.manager.detach).toHaveBeenCalled();
  });
  it("reports a detach rejection as an error message", async () => {
    const h = setup();
    h.manager.detach.mockRejectedValueOnce(new Error("nope"));
    const c = h.connect();
    c.send({ type: "detach" });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toEqual([{ type: "error", message: "nope" }]);
  });
  it("reports an attach rejection as an error message", async () => {
    const h = setup();
    h.manager.attach.mockRejectedValueOnce(new Error("nope"));
    const c = h.connect();
    c.send({ type: "attach", tabId: 4 });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toEqual([{ type: "error", message: "nope" }]);
  });
  it("getSnapshot returns state and all summaries", () => {
    const h = setup();
    h.store.set(1, mkEntry(1, 200));
    const c = h.connect();
    c.send({ type: "getSnapshot" });
    expect(c.sent).toEqual([
      {
        type: "snapshot",
        state: { kind: "detached" },
        entries: [toSummary(mkEntry(1, 200))],
        intercept: emptyIntercept,
        ui: { iconAction: "popup", responsibleUseAcked: false },
      },
    ]);
  });
  it("getSnapshot waits for the acknowledgement to load so a restarted worker is not read as unacknowledged", async () => {
    const h = setup();
    let loaded!: () => void;
    const ready = new Promise<void>((resolve) => (loaded = resolve));
    Object.assign(h.ui, { whenReady: () => ready });
    const c = h.connect();
    c.send({ type: "getSnapshot" });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toEqual([]);
    await h.ui.acceptResponsibleUse();
    loaded();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toMatchObject([{ type: "snapshot", ui: { responsibleUseAcked: true } }]);
  });
  it("getEntry returns the full entry or null", () => {
    const h = setup();
    h.store.set(1, mkEntry(1, 200));
    const c = h.connect();
    c.send({ type: "getEntry", id: 1 });
    c.send({ type: "getEntry", id: 99 });
    expect(c.sent).toEqual([
      { type: "entry", id: 1, entry: mkEntry(1, 200) },
      { type: "entry", id: 99, entry: null },
    ]);
  });
  it("getEntry loads an evicted body once and sends the entry again with it", async () => {
    const h = setup();
    h.store.set(1, withBody(1, { base64: "", unavailable: "evicted" }));
    const c = h.connect();
    c.send({ type: "getEntry", id: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.collector.loadBody).toHaveBeenCalledTimes(1);
    const bodies = c.sent.flatMap((m) =>
      m.type === "entry"
        ? [m.entry?.response?.body?.unavailable ?? m.entry?.response?.body?.base64]
        : [],
    );
    expect(bodies).toEqual(["evicted", "b2s="]);
  });

  it("getEntry does not ask for a body that is present or final", async () => {
    const h = setup();
    h.store.set(1, mkEntry(1, 200));
    h.store.set(2, withBody(2, { base64: "", unavailable: "too large" }));
    const c = h.connect();
    c.send({ type: "getEntry", id: 1 });
    c.send({ type: "getEntry", id: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.collector.loadBody).not.toHaveBeenCalled();
    expect(c.sent).toHaveLength(2);
  });

  it("a body that stays unavailable after the load is sent once, not looped", async () => {
    const h = setup();
    h.store.set(1, withBody(1, { base64: "", unavailable: "not loaded" }));
    h.collector.loadBody.mockImplementation(() => Promise.resolve());
    const c = h.connect();
    c.send({ type: "getEntry", id: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toHaveLength(1);
  });

  it("history.loadBody forces the load of an unloaded body and sends the entry with it", async () => {
    const h = setup();
    h.store.set(1, withBody(1, { base64: "", unavailable: "compressed body size unknown" }));
    const c = h.connect();
    c.send({ type: "history.loadBody", id: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.collector.loadBody).toHaveBeenCalledWith(1, { force: true });
    expect(c.sent).toHaveLength(1);
    expect(c.sent[0]).toMatchObject({ type: "entry", id: 1 });
  });

  it("clearHistory clears and tells every port without resending the queue", () => {
    const h = setup();
    h.store.set(1, mkEntry(1));
    const a = h.connect();
    const b = h.connect();
    a.send({ type: "clearHistory" });
    expect(h.store.size).toBe(0);
    expect(a.sent).toEqual([{ type: "history.cleared" }]);
    expect(b.sent).toEqual([{ type: "history.cleared" }]);
  });
  it("clearHistory drops pending upserts", () => {
    const h = setup();
    const c = h.connect();
    h.change([mkEntry(1)]);
    c.send({ type: "clearHistory" });
    c.sent.length = 0;
    vi.advanceTimersByTime(1000);
    expect(c.sent).toEqual([]);
  });
});

describe("fan-out", () => {
  it("broadcasts state changes to every port", () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    h.setState({ kind: "attaching", tabId: 2 });
    const m = { type: "state", state: { kind: "attaching", tabId: 2 } };
    expect(a.sent).toEqual([m]);
    expect(b.sent).toEqual([m]);
  });
  it("stops sending to a disconnected port", () => {
    const h = setup();
    const a = h.connect();
    a.drop();
    h.setState({ kind: "attaching", tabId: 2 });
    expect(a.sent).toEqual([]);
  });
  it("drops a port whose postMessage throws", () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    a.port.postMessage = () => {
      throw new Error("disconnected");
    };
    h.setState({ kind: "attaching", tabId: 2 });
    h.setState({ kind: "attaching", tabId: 3 });
    expect(b.sent).toHaveLength(2);
  });
});

describe("history batching", () => {
  it("drops the pending batch when the last port disconnects", () => {
    const h = setup();
    const c = h.connect();
    h.change([mkEntry(1)]);
    c.drop();
    vi.advanceTimersByTime(1000);
    expect(c.sent).toEqual([]);
  });
  it("keeps working for a new port after every port has gone", () => {
    const h = setup();
    const old = h.connect();
    h.change([mkEntry(1)]);
    old.drop();
    const fresh = h.connect();
    h.change([mkEntry(2)]);
    vi.advanceTimersByTime(250);
    expect(old.sent).toEqual([]);
    expect(fresh.sent).toEqual([{ type: "history", upserts: [toSummary(mkEntry(2))] }]);
  });
  it("sends nothing before the window ends, then one batch", () => {
    const h = setup();
    const c = h.connect();
    h.change([mkEntry(1)]);
    vi.advanceTimersByTime(249);
    expect(c.sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(c.sent).toEqual([{ type: "history", upserts: [toSummary(mkEntry(1))] }]);
  });
  it("merges upserts by id, keeping the latest", () => {
    const h = setup();
    const c = h.connect();
    h.change([mkEntry(1), mkEntry(2)]);
    h.change([mkEntry(1, 200)]);
    vi.advanceTimersByTime(250);
    expect(c.sent).toEqual([
      { type: "history", upserts: [toSummary(mkEntry(1, 200)), toSummary(mkEntry(2))] },
    ]);
  });
  it("flushes at most once per 250 ms and sends nothing when idle", () => {
    const h = setup();
    const c = h.connect();
    h.change([mkEntry(1)]);
    vi.advanceTimersByTime(250);
    h.change([mkEntry(2)]);
    vi.advanceTimersByTime(100);
    h.change([mkEntry(3)]);
    vi.advanceTimersByTime(150);
    expect(c.sent).toHaveLength(2);
    vi.advanceTimersByTime(5000);
    expect(c.sent).toHaveLength(2);
  });
  it("fans a batch out to all ports", () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    h.change([mkEntry(1)]);
    vi.advanceTimersByTime(250);
    expect(a.sent).toHaveLength(1);
    expect(b.sent).toHaveLength(1);
  });
});

describe("intercept", () => {
  it("routes toggles and scope to the binding", () => {
    const h = setup();
    const c = h.connect();
    c.send({ type: "intercept.set", requests: true });
    c.send({ type: "intercept.responses", enabled: true });
    c.send({ type: "intercept.responses", enabled: false, mode: "marked" });
    c.send({ type: "intercept.scope", scope: DEFAULT_SCOPE });
    c.send({ type: "intercept.forwardAll" });
    expect(h.intercept.setEnabled).toHaveBeenCalledWith(true);
    expect(h.intercept.setResponses).toHaveBeenNthCalledWith(1, true, "all");
    expect(h.intercept.setResponses).toHaveBeenNthCalledWith(2, false, "marked");
    expect(h.intercept.setScope).toHaveBeenCalledWith(DEFAULT_SCOPE);
    expect(h.intercept.forwardAll).toHaveBeenCalled();
  });

  it("rejects an invalid scope without touching the binding", () => {
    const h = setup();
    const c = h.connect();
    c.send({ type: "intercept.scope", scope: { ...DEFAULT_SCOPE, extra: true } });
    expect(h.intercept.setScope).not.toHaveBeenCalled();
  });

  it("answers forward and drop with their result on the asking port only", async () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    a.send({
      type: "intercept.forward",
      id: "root:1",
      raw: "GET / HTTP/1.1",
      interceptResponse: true,
    });
    a.send({ type: "intercept.drop", id: "root:2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.intercept.forward).toHaveBeenCalledWith("root:1", "GET / HTTP/1.1", {
      interceptResponse: true,
    });
    expect(a.sent).toEqual([
      { type: "intercept.result", result: { id: "root:1", ok: true, warnings: [] } },
      { type: "intercept.result", result: { id: "root:2", ok: true, warnings: [] } },
    ]);
    expect(b.sent).toEqual([]);
  });

  it("forwards without options when the UI gave none", () => {
    const h = setup();
    h.connect().send({ type: "intercept.forward", id: "root:1" });
    expect(h.intercept.forward).toHaveBeenCalledWith("root:1", undefined, {});
  });

  it("answers bulk forward and drop with one result per id", async () => {
    const h = setup();
    const c = h.connect();
    c.send({ type: "intercept.forwardMany", ids: ["a", "b"] });
    c.send({ type: "intercept.dropMany", ids: ["c"] });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent.map((m) => m.type === "intercept.result" && m.result.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("reports a rejected intercept command as an error", async () => {
    const h = setup();
    h.intercept.setEnabled.mockRejectedValueOnce(new Error("nope"));
    const c = h.connect();
    c.send({ type: "intercept.set", requests: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toEqual([{ type: "error", message: "nope" }]);
  });

  const asState = (m: BgToUi | undefined) => {
    if (m?.type !== "intercept.state") throw new Error("expected intercept.state");
    return m;
  };
  const asDelta = (m: BgToUi | undefined) => {
    if (m?.type !== "intercept.delta") throw new Error("expected intercept.delta");
    return m;
  };

  it("sends the first change as a light list and later ones as deltas", async () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    const on = { ...OFF, requests: true };
    h.setIntercept(on, [paused("root:1")]);
    h.setIntercept(on, [paused("root:1"), paused("root:2")]);
    expect(a.sent).toEqual([]);
    // The first change of a quiet period goes out at once, so a toggle feels immediate.
    await vi.advanceTimersByTimeAsync(0);
    expect(a.sent).toHaveLength(1);
    const msg = asState(a.sent[0]);
    expect(msg.state).toEqual(on);
    expect(msg.queue.map((q) => q.id)).toEqual(["root:1", "root:2"]);
    expect(msg.queue[0]).not.toHaveProperty("raw");
    expect(msg.queue.map((q) => q.hasDraft)).toEqual([false, true]);
    expect(b.sent).toEqual(a.sent);

    await vi.advanceTimersByTimeAsync(200);
    const q = h.queue();
    h.setIntercept(on, [...q, paused("root:3")]);
    await vi.advanceTimersByTimeAsync(0);
    const delta = asDelta(a.sent[1]);
    expect(delta.v).toBe(msg.v + 1);
    expect(delta.upserts.map((u) => u.id)).toEqual(["root:3"]);
    expect(delta.removed).toEqual([]);
  });

  it("a delta names removed ids and replaced items, and skips unchanged ones", async () => {
    const h = setup();
    const a = h.connect();
    const one = paused("root:1");
    const two = paused("root:2");
    h.setIntercept(OFF, [one, two]);
    await vi.advanceTimersByTimeAsync(200);
    const first = asState(a.sent[0]);
    const twoRev = first.queue[1]?.rev;
    const edited = { ...one, pausedAt: 99 };
    h.setIntercept(OFF, [edited, two]);
    await vi.advanceTimersByTimeAsync(200);
    const d1 = asDelta(a.sent[1]);
    expect(d1.upserts.map((u) => u.id)).toEqual(["root:1"]);
    expect(d1.upserts[0]?.rev).not.toBe(first.queue[0]?.rev);
    h.setIntercept(OFF, [edited]);
    await vi.advanceTimersByTimeAsync(200);
    const d2 = asDelta(a.sent[2]);
    expect(d2.removed).toEqual(["root:2"]);
    expect(d2.upserts).toEqual([]);
    expect(d2.v).toBe(d1.v + 1);
    expect(twoRev).toBeGreaterThan(0);
  });

  it("sends a message only when something changed for that port", async () => {
    const h = setup();
    const a = h.connect();
    const one = paused("root:1");
    h.setIntercept(OFF, [one]);
    await vi.advanceTimersByTimeAsync(200);
    h.setIntercept(OFF, [one]);
    await vi.advanceTimersByTimeAsync(200);
    expect(a.sent).toHaveLength(1);
  });

  it("falls back to the whole list when a change reorders the queue", async () => {
    const h = setup();
    const a = h.connect();
    const one = paused("root:1");
    const two = paused("root:2");
    h.setIntercept(OFF, [one, two]);
    await vi.advanceTimersByTimeAsync(200);
    h.setIntercept(OFF, [two, one]);
    await vi.advanceTimersByTimeAsync(200);
    expect(asState(a.sent[1]).queue.map((q) => q.id)).toEqual(["root:2", "root:1"]);
  });

  it("a draft changing on an unchanged item goes out as an overlay", async () => {
    const h = setup();
    const a = h.connect();
    h.intercept.hasDraft.mockImplementation(() => false);
    h.setIntercept(OFF, [paused("root:1")]);
    await vi.advanceTimersByTimeAsync(200);
    h.intercept.hasDraft.mockImplementation((id: string) => id === "root:1");
    h.fireIntercept();
    await vi.advanceTimersByTimeAsync(200);
    const d = asDelta(a.sent[1]);
    expect(d.upserts).toEqual([]);
    expect(d.draftOn).toEqual(["root:1"]);
    h.intercept.hasDraft.mockImplementation(() => false);
    h.fireIntercept();
    await vi.advanceTimersByTimeAsync(200);
    expect(asDelta(a.sent[2]).draftOff).toEqual(["root:1"]);
  });

  it("marks only drafts owned by another surface", async () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    h.intercept.hasDraft.mockImplementation(
      (id: string, excluding?: object) => id === "root:1" && excluding !== a.port,
    );
    h.setIntercept(OFF, [paused("root:1")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(asState(a.sent[0]).queue[0]?.hasDraft).toBe(false);
    expect(asState(b.sent[0]).queue[0]?.hasDraft).toBe(true);
  });

  it("changes after a broadcast wait for the 100 ms window and go out as one", async () => {
    const h = setup();
    const a = h.connect();
    const one = paused("root:1");
    h.setIntercept(OFF, [one]);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(40);
    h.setIntercept(OFF, [one, paused("root:2")]);
    h.setIntercept(OFF, [one, paused("root:2"), paused("root:3")]);
    await vi.advanceTimersByTimeAsync(59);
    expect(a.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(a.sent).toHaveLength(2);
    expect(asDelta(a.sent[1]).upserts.map((q) => q.id)).toEqual(["root:2", "root:3"]);
    // Quiet again: the next change goes out at once.
    await vi.advanceTimersByTimeAsync(200);
    h.setIntercept(OFF, []);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.sent).toHaveLength(3);
  });

  it("a flood of changes is at most one broadcast per 100 ms", async () => {
    const h = setup();
    const a = h.connect();
    const all: PausedItem[] = [];
    for (let i = 0; i < 1000; i++) {
      all.push(paused(`root:${i}`));
      h.setIntercept(OFF, [...all]);
      if (i % 100 === 0) await vi.advanceTimersByTimeAsync(10);
    }
    await vi.advanceTimersByTimeAsync(300);
    // About 100 ms of flood: the leading message plus one or two trailing ones.
    expect(a.sent.length).toBeLessThanOrEqual(3);
    const ids = new Set<string>();
    for (const m of a.sent) {
      for (const q of m.type === "intercept.state" ? m.queue : asDelta(m).upserts) ids.add(q.id);
    }
    expect(ids.size).toBe(1000);
  });

  it("answers getRaw with the raw text and the item's revision, and null once it is gone", () => {
    const h = setup();
    const c = h.connect();
    h.setIntercept(OFF, [paused("root:1")]);
    c.send({ type: "intercept.getRaw", id: "root:1" });
    const reply = c.sent.find((m) => m.type === "intercept.raw");
    if (reply?.type !== "intercept.raw") throw new Error("expected intercept.raw");
    expect(reply.text?.raw).toMatch(/^GET \/p HTTP\/1.1/);
    expect(reply.text?.id).toBe("root:1");
    h.setIntercept(OFF, []);
    c.send({ type: "intercept.getRaw", id: "root:1" });
    expect(c.sent.at(-1)).toEqual({ type: "intercept.raw", id: "root:1", text: null });
  });

  it("a getRaw reply carries the revision the row will carry", async () => {
    const h = setup();
    const c = h.connect();
    h.setIntercept(OFF, [paused("root:1")]);
    c.send({ type: "intercept.getRaw", id: "root:1" });
    await vi.advanceTimersByTimeAsync(0);
    const reply = c.sent.find((m) => m.type === "intercept.raw");
    const row = asState(c.sent.find((m) => m.type === "intercept.state")).queue[0];
    if (reply?.type !== "intercept.raw") throw new Error("expected intercept.raw");
    expect(reply.text?.rev).toBe(row?.rev);
  });

  it("resync answers with the whole list at the next version", async () => {
    const h = setup();
    const c = h.connect();
    h.setIntercept(OFF, [paused("root:1")]);
    await vi.advanceTimersByTimeAsync(0);
    const before = asState(c.sent[0]);
    c.send({ type: "intercept.resync" });
    const again = asState(c.sent[1]);
    expect(again.v).toBe(before.v + 1);
    expect(again.queue.map((q) => q.id)).toEqual(["root:1"]);
  });

  it("gives the popup only the first rows, a count and the recent history", async () => {
    const h = setup();
    for (let i = 1; i <= 30; i++) h.store.set(i, mkEntry(i, 200));
    const popup = h.connect({ url: `${UI}popup.html` });
    popup.send({ type: "hello", surface: "popup" });
    const full = h.connect();
    full.send({ type: "hello", surface: "sidepanel" });
    const items = Array.from({ length: 12 }, (_, i) => paused(`root:${i}`));
    h.setIntercept(OFF, items);
    popup.send({ type: "getSnapshot" });
    full.send({ type: "getSnapshot" });
    const p = popup.sent.find((m) => m.type === "snapshot");
    const f = full.sent.find((m) => m.type === "snapshot");
    if (p?.type !== "snapshot" || f?.type !== "snapshot") throw new Error("expected snapshots");
    expect(p.entries).toHaveLength(20);
    expect(p.entries.at(-1)?.id).toBe(30);
    expect(p.intercept.queue).toHaveLength(5);
    expect(p.intercept.total).toBe(12);
    expect(f.entries).toHaveLength(30);
    expect(f.intercept.queue).toHaveLength(12);
    expect(f.intercept).not.toHaveProperty("total");

    popup.sent.length = 0;
    await vi.advanceTimersByTimeAsync(200);
    h.setIntercept(OFF, [...items, paused("root:99")]);
    await vi.advanceTimersByTimeAsync(0);
    // Beyond the first rows only the count moved, which is still worth telling.
    const m = asState(popup.sent[0]);
    expect(m.total).toBe(13);
    expect(m.queue).toHaveLength(5);
    popup.sent.length = 0;
    await vi.advanceTimersByTimeAsync(200);
    h.setIntercept(OFF, [...items, paused("root:99")]);
    await vi.advanceTimersByTimeAsync(200);
    expect(popup.sent).toEqual([]);
  });

  it("records a surface's draft marks under its own port and forgets them when it goes", () => {
    const h = setup();
    const a = h.connect();
    a.send({ type: "intercept.draft", id: "root:1", edited: true });
    expect(h.intercept.setDraft).toHaveBeenCalledWith("root:1", a.port, true);
    a.send({ type: "intercept.draft", id: "root:1", edited: false });
    expect(h.intercept.setDraft).toHaveBeenLastCalledWith("root:1", a.port, false);
    a.drop();
    expect(h.intercept.forgetDrafts).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RELEASE_GRACE_MS);
    expect(h.intercept.forgetDrafts).toHaveBeenCalledWith(a.port);
  });

  it("keeps a dropped surface's draft marks through a reconnect within the grace period", async () => {
    const h = setup();
    const a = h.connect();
    h.connect();
    a.send({ type: "intercept.draft", id: "root:1", edited: true });
    a.drop();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS - 1);
    expect(h.intercept.forgetDrafts).not.toHaveBeenCalled();
  });

  it("the snapshot carries the intercept state and queue", () => {
    const h = setup();
    const c = h.connect();
    h.setIntercept(OFF, [paused("root:9")]);
    c.send({ type: "getSnapshot" });
    const snap = c.sent.find((m) => m.type === "snapshot");
    if (snap?.type !== "snapshot") throw new Error("expected snapshot");
    expect(snap.intercept.queue.map((q) => q.id)).toEqual(["root:9"]);
    expect(snap.intercept.queue[0]).not.toHaveProperty("raw");
  });

  it("tells the binding once when the first surface arrives and once after the grace period", async () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    h.connect({ name: "other" });
    expect(h.intercept.uiConnected).toHaveBeenCalledTimes(1);
    a.drop();
    a.drop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.intercept.uiDisconnected).not.toHaveBeenCalled();
    b.drop();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS - 1);
    expect(h.intercept.uiDisconnected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.intercept.uiDisconnected).toHaveBeenCalledTimes(1);
  });

  it("disconnect, 1.4 s, reconnect: nothing is released", async () => {
    const h = setup();
    h.connect().drop();
    await vi.advanceTimersByTimeAsync(1400);
    h.connect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.intercept.uiDisconnected).not.toHaveBeenCalled();
  });

  it("an open dashboard tab with no live port extends the grace, but only so far", async () => {
    const dashboardOpen = vi.fn(() => Promise.resolve(true));
    const h = setup({ dashboardOpen });
    h.connect().drop();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS * 2);
    expect(h.intercept.uiDisconnected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS);
    expect(h.intercept.uiDisconnected).toHaveBeenCalledTimes(1);
  });

  it("a dashboard that reconnects during the extension keeps interception", async () => {
    const h = setup({ dashboardOpen: () => Promise.resolve(true) });
    h.connect().drop();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS + 500);
    h.connect();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.intercept.uiDisconnected).not.toHaveBeenCalled();
    expect(h.intercept.uiConnected).toHaveBeenCalledTimes(1);
  });

  it("releases at once after the grace when no dashboard tab is open", async () => {
    const h = setup({ dashboardOpen: () => Promise.resolve(false) });
    h.connect().drop();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS);
    expect(h.intercept.uiDisconnected).toHaveBeenCalledTimes(1);
  });

  it("a failing dashboard lookup never blocks the release", async () => {
    const h = setup({ dashboardOpen: () => Promise.reject(new Error("no tabs")) });
    h.connect().drop();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS);
    expect(h.intercept.uiDisconnected).toHaveBeenCalledTimes(1);
  });

  it("dismissing the notice reaches the binding", () => {
    const h = setup();
    h.connect().send({ type: "notice.dismiss" });
    expect(h.intercept.dismissNotice).toHaveBeenCalledTimes(1);
  });

  it("a surface reconnecting within the grace period cancels the release", async () => {
    const h = setup();
    const popup = h.connect({ url: `${UI}popup.html` });
    popup.drop();
    await vi.advanceTimersByTimeAsync(1000);
    h.connect({ url: `${UI}sidepanel.html` });
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.intercept.uiDisconnected).not.toHaveBeenCalled();
    expect(h.intercept.uiConnected).toHaveBeenCalledTimes(1);
  });

  it("connecting after the release counts as a fresh first surface", async () => {
    const h = setup();
    h.connect().drop();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS);
    h.connect();
    expect(h.intercept.uiConnected).toHaveBeenCalledTimes(2);
  });

  it("counts a port whose postMessage throws as gone, once", async () => {
    const h = setup();
    const a = h.connect();
    a.port.postMessage = () => {
      throw new Error("disconnected");
    };
    h.setState({ kind: "attaching", tabId: 2 });
    a.drop();
    await vi.advanceTimersByTimeAsync(RELEASE_GRACE_MS);
    expect(h.intercept.uiDisconnected).toHaveBeenCalledTimes(1);
  });

  it("accepts the popup and side panel pages and rejects a sibling page", () => {
    const h = setup();
    expect(
      h.connect({ url: `${UI}popup.html?surface=popup` }).port.disconnect,
    ).not.toHaveBeenCalled();
    expect(h.connect({ url: `${UI}sidepanel.html` }).port.disconnect).not.toHaveBeenCalled();
    expect(h.connect({ url: `${UI}other.html` }).port.disconnect).toHaveBeenCalled();
  });

  it("the snapshot carries the icon action", () => {
    const h = setup();
    const c = h.connect();
    c.send({ type: "getSnapshot" });
    expect(c.sent[0]).toMatchObject({ type: "snapshot", ui: { iconAction: "popup" } });
  });

  it("ui.setIconAction applies the mode and tells every surface", async () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    a.send({ type: "ui.setIconAction", mode: "sidepanel" });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.ui.setIconAction).toHaveBeenCalledWith("sidepanel");
    const msg = { type: "ui.state", ui: { iconAction: "sidepanel", responsibleUseAcked: false } };
    expect(a.sent).toContainEqual(msg);
    expect(b.sent).toContainEqual(msg);
  });

  it("a failing ui.setIconAction is reported to the sender", async () => {
    const h = setup();
    const a = h.connect();
    h.ui.setIconAction.mockRejectedValueOnce(new Error("no side panel"));
    a.send({ type: "ui.setIconAction", mode: "sidepanel" });
    await vi.advanceTimersByTimeAsync(0);
    expect(a.sent).toContainEqual({ type: "error", message: "no side panel" });
  });

  it("tells every surface the mode even when applying it failed halfway", async () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    h.ui.setIconAction.mockRejectedValueOnce(new Error("quota"));
    a.send({ type: "ui.setIconAction", mode: "dashboard" });
    await vi.advanceTimersByTimeAsync(0);
    expect(b.sent).toContainEqual({
      type: "ui.state",
      ui: { iconAction: "popup", responsibleUseAcked: false },
    });
  });

  it("ui.ackResponsibleUse persists acceptance and broadcasts ui.state to every surface", async () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    a.send({ type: "ui.ackResponsibleUse", version: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.ui.acceptResponsibleUse).toHaveBeenCalledWith(1);
    const msg = { type: "ui.state", ui: { iconAction: "popup", responsibleUseAcked: true } };
    expect(a.sent).toContainEqual(msg);
    expect(b.sent).toContainEqual(msg);
  });

  it("a failing ui.ackResponsibleUse is reported to the sender", async () => {
    const h = setup();
    const a = h.connect();
    h.ui.acceptResponsibleUse.mockRejectedValueOnce(new Error("Invalid acknowledgement version."));
    a.send({ type: "ui.ackResponsibleUse", version: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(a.sent).toContainEqual({ type: "error", message: "Invalid acknowledgement version." });
  });

  it("a failing state broadcast is logged and reported, not thrown", async () => {
    const h = setup();
    const c = h.connect();
    h.failQueue();
    expect(() => h.setIntercept(OFF, [])).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toEqual([{ type: "error", message: "bad item" }]);
    expect(h.log).toHaveBeenCalledWith("intercept state broadcast failed", expect.any(Error));
  });
});

describe("repeater", () => {
  it("forwards repeater.send and replies with repeater.result on the asking port only", async () => {
    const h = setup();
    const a = h.connect();
    const b = h.connect();
    a.send({
      type: "repeater.send",
      id: "rep-1",
      raw: "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n",
      followRedirects: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.repeater.send).toHaveBeenCalledWith("GET / HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(a.sent).toEqual([{ type: "repeater.result", id: "rep-1", result: h.repeaterResult }]);
    expect(b.sent).toEqual([]);
  });

  it("forwards optional scheme on repeater.send when present", async () => {
    const h = setup();
    const c = h.connect();
    c.send({
      type: "repeater.send",
      id: "rep-2",
      raw: "GET / HTTP/1.1\r\nHost: localhost:3000\r\n\r\n",
      followRedirects: true,
      scheme: "http",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.repeater.send).toHaveBeenCalledWith("GET / HTTP/1.1\r\nHost: localhost:3000\r\n\r\n", {
      followRedirects: true,
      scheme: "http",
    });
  });

  it("ignores invalid repeater.send messages", () => {
    const h = setup();
    const c = h.connect();
    c.send({ type: "repeater.send", id: "", raw: "GET /", followRedirects: true });
    expect(h.repeater.send).not.toHaveBeenCalled();
  });

  it("reports an unexpected repeater rejection as an error and a repeater.result on the asking port", async () => {
    const h = setup();
    h.repeater.send.mockRejectedValueOnce(new Error("boom"));
    const c = h.connect();
    c.send({ type: "repeater.send", id: "rep-1", raw: "GET /", followRedirects: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toEqual([
      { type: "error", message: "boom" },
      {
        type: "repeater.result",
        id: "rep-1",
        result: {
          status: 0,
          statusText: "",
          httpVersion: "",
          headers: [],
          timings: { sentAt: expect.any(Number), ms: 0 },
          size: 0,
          warnings: [],
          error: "boom",
        },
      },
    ]);
  });

  it("does not post repeater.result on rejection if the asking port disconnected while sending", async () => {
    const h = setup();
    let rejectSend!: (err: unknown) => void;
    h.repeater.send.mockImplementationOnce(
      () => new Promise<RepeaterResultDto>((_r, rej) => (rejectSend = rej)),
    );
    const c = h.connect();
    c.send({ type: "repeater.send", id: "rep-1", raw: "GET /", followRedirects: true });
    c.drop();
    rejectSend(new Error("boom"));
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent.filter((m) => m.type === "repeater.result")).toEqual([]);
  });

  it("does not post repeater.result if the asking port disconnected while sending", async () => {
    const h = setup();
    let resolveSend!: (r: RepeaterResultDto) => void;
    h.repeater.send.mockImplementationOnce(
      () => new Promise<RepeaterResultDto>((r) => (resolveSend = r)),
    );
    const c = h.connect();
    c.send({ type: "repeater.send", id: "rep-1", raw: "GET /", followRedirects: true });
    c.drop();
    resolveSend(h.repeaterResult);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.sent).toEqual([]);
  });
});
