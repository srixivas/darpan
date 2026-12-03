import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUiPortHub, type PortLike } from "./ui-port";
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
  contextType: "page",
  resourceType: "XHR",
  startedAt: 1,
  request: { method: "GET", url: `https://example.com/${id}`, httpVersion: "h2", headers: [] },
  ...(status ? { response: { status, statusText: "", httpVersion: "h2", headers: [] } } : {}),
  state: status ? "complete" : "pending",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
});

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
const emptyIntercept = { state: OFF, queue: [] };

function setup() {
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
    forwardMany: vi.fn((ids: string[]) => Promise.resolve(ids.map(result))),
    dropMany: vi.fn((ids: string[]) => Promise.resolve(ids.map(result))),
    forwardAll: vi.fn(() => Promise.resolve()),
    uiConnected: vi.fn(),
    uiDisconnected: vi.fn(() => Promise.resolve()),
    setDraft: vi.fn(),
    hasDraft: vi.fn((id: string) => id === "root:2"),
    forgetDrafts: vi.fn(),
  };
  let iconAction: IconAction = "popup";
  const ui = {
    get: () => ({ iconAction }),
    setIconAction: vi.fn((mode: IconAction) => Promise.resolve(void (iconAction = mode))),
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
        ui: { iconAction: "popup" },
      },
    ]);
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
  it("clearHistory clears and broadcasts an empty snapshot", () => {
    const h = setup();
    h.store.set(1, mkEntry(1));
    const a = h.connect();
    const b = h.connect();
    a.send({ type: "clearHistory" });
    const empty = {
      type: "snapshot",
      state: { kind: "detached" },
      entries: [],
      intercept: emptyIntercept,
      ui: { iconAction: "popup" },
    };
    expect(a.sent).toEqual([empty]);
    expect(b.sent).toEqual([empty]);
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

  it("broadcasts the state and queue once per burst of changes", async () => {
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
    const msg = a.sent[0];
    if (msg?.type !== "intercept.state") throw new Error("expected intercept.state");
    expect(msg.state).toEqual(on);
    expect(msg.queue.map((q) => q.id)).toEqual(["root:1", "root:2"]);
    expect(msg.queue[0]?.raw).toMatch(/^GET \/p HTTP\/1.1/);
    expect(msg.queue.map((q) => q.hasDraft)).toEqual([false, true]);
    expect(b.sent).toEqual(a.sent);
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
    const fromA = a.sent[0];
    const fromB = b.sent[0];
    if (fromA?.type !== "intercept.state" || fromB?.type !== "intercept.state") {
      throw new Error("expected intercept.state");
    }
    expect(fromA.queue[0]?.hasDraft).toBe(false);
    expect(fromB.queue[0]?.hasDraft).toBe(true);
  });

  it("changes after a broadcast wait for the 100 ms window and go out as one", async () => {
    const h = setup();
    const a = h.connect();
    h.setIntercept(OFF, [paused("root:1")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(40);
    h.setIntercept(OFF, [paused("root:2")]);
    h.setIntercept(OFF, [paused("root:3")]);
    await vi.advanceTimersByTimeAsync(59);
    expect(a.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(a.sent).toHaveLength(2);
    const last = a.sent[1];
    if (last?.type !== "intercept.state") throw new Error("expected intercept.state");
    expect(last.queue.map((q) => q.id)).toEqual(["root:3"]);
    // Quiet again: the next change goes out at once.
    await vi.advanceTimersByTimeAsync(200);
    h.setIntercept(OFF, []);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.sent).toHaveLength(3);
  });

  it("a flood of changes is at most one broadcast per 100 ms", async () => {
    const h = setup();
    const a = h.connect();
    for (let i = 0; i < 1000; i++) {
      h.setIntercept(OFF, [paused(`root:${i}`)]);
      if (i % 100 === 0) await vi.advanceTimersByTimeAsync(10);
    }
    await vi.advanceTimersByTimeAsync(300);
    // About 100 ms of flood: the leading message plus one or two trailing ones.
    expect(a.sent.length).toBeLessThanOrEqual(3);
    const last = a.sent.at(-1);
    if (last?.type !== "intercept.state") throw new Error("expected intercept.state");
    expect(last.queue.map((q) => q.id)).toEqual(["root:999"]);
  });

  it("records a surface's draft marks under its own port and forgets them when it goes", () => {
    const h = setup();
    const a = h.connect();
    a.send({ type: "intercept.draft", id: "root:1", edited: true });
    expect(h.intercept.setDraft).toHaveBeenCalledWith("root:1", a.port, true);
    a.send({ type: "intercept.draft", id: "root:1", edited: false });
    expect(h.intercept.setDraft).toHaveBeenLastCalledWith("root:1", a.port, false);
    a.drop();
    expect(h.intercept.forgetDrafts).toHaveBeenCalledWith(a.port);
  });

  it("the snapshot carries the intercept state and queue", () => {
    const h = setup();
    const c = h.connect();
    h.setIntercept(OFF, [paused("root:9")]);
    c.send({ type: "getSnapshot" });
    const snap = c.sent.find((m) => m.type === "snapshot");
    if (snap?.type !== "snapshot") throw new Error("expected snapshot");
    expect(snap.intercept.queue.map((q) => q.id)).toEqual(["root:9"]);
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
    await vi.advanceTimersByTimeAsync(1499);
    expect(h.intercept.uiDisconnected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.intercept.uiDisconnected).toHaveBeenCalledTimes(1);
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
    await vi.advanceTimersByTimeAsync(1500);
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
    await vi.advanceTimersByTimeAsync(1500);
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
    const msg = { type: "ui.state", ui: { iconAction: "sidepanel" } };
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
    expect(b.sent).toContainEqual({ type: "ui.state", ui: { iconAction: "popup" } });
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
