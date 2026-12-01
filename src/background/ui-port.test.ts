import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUiPortHub, type PortLike } from "./ui-port";
import { toSummary, type HistoryEntry } from "./capture/types";
import type { SessionState } from "./session/state";
import type { BgToUi } from "../shared/messages";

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
  createUiPortHub({
    ports: { onConnect: (l) => (onConnect = l) },
    extensionId: ID,
    uiBaseUrl: UI,
    version: () => "9.9.9",
    manager,
    collector,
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
    manager,
    collector,
    store,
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
      { type: "snapshot", state: { kind: "detached" }, entries: [toSummary(mkEntry(1, 200))] },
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
    const empty = { type: "snapshot", state: { kind: "detached" }, entries: [] };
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
