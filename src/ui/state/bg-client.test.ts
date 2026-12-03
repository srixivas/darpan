import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistorySummaryDto } from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import type { UiToBg } from "../../shared/messages";

const e = (id: number, status?: number): HistorySummaryDto => ({
  id,
  requestId: `r${id}`,
  contextType: "page",
  resourceType: "XHR",
  startedAt: id,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  method: "GET",
  url: "https://example.com/",
  ...(status === undefined ? {} : { status }),
});

class FakePort {
  sent: UiToBg[] = [];
  private messageListeners: ((m: unknown) => void)[] = [];
  private disconnectListeners: (() => void)[] = [];
  onMessage = { addListener: (fn: (m: unknown) => void) => this.messageListeners.push(fn) };
  onDisconnect = { addListener: (fn: () => void) => this.disconnectListeners.push(fn) };
  postMessage(m: UiToBg): void {
    this.sent.push(m);
  }
  disconnect(): void {}
  receive(m: unknown): void {
    for (const fn of this.messageListeners) fn(m);
  }
  drop(): void {
    for (const fn of this.disconnectListeners) fn();
  }
}

const detached = { kind: "detached" } as const;
const snapshot = (entries: HistorySummaryDto[]) => ({
  type: "snapshot",
  state: detached,
  entries,
});

let ports: FakePort[];

async function load() {
  vi.resetModules();
  return import("./bg-client");
}

beforeEach(() => {
  vi.useFakeTimers();
  ports = [];
  vi.stubGlobal("chrome", {
    runtime: {
      lastError: undefined,
      connect: () => {
        const p = new FakePort();
        ports.push(p);
        return p;
      },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("bg-client", () => {
  it("says hello with its surface first on every connection", async () => {
    const c = await load();
    const stop = c.startClient("popup");
    expect(ports[0]?.sent[0]).toEqual({ type: "hello", surface: "popup" });
    ports[0]?.drop();
    await vi.advanceTimersByTimeAsync(300);
    expect(ports[1]?.sent[0]).toEqual({ type: "hello", surface: "popup" });
    stop();
  });

  it("keeps the icon action from snapshots and ui.state", async () => {
    const c = await load();
    const stop = c.startClient();
    ports[0]?.receive({
      ...snapshot([]),
      ui: { iconAction: "dashboard", responsibleUseAcked: true },
    });
    expect(c.uiSettings.value.iconAction).toBe("dashboard");
    ports[0]?.receive({
      type: "ui.state",
      ui: { iconAction: "sidepanel", responsibleUseAcked: true },
    });
    expect(c.uiSettings.value.iconAction).toBe("sidepanel");
    c.setIconAction("popup");
    expect(ports[0]?.sent.at(-1)).toEqual({ type: "ui.setIconAction", mode: "popup" });
    stop();
  });

  it("gates attach behind responsible use acknowledgement", async () => {
    const c = await load();
    const stop = c.startClient();
    ports[0]?.receive({
      ...snapshot([]),
      ui: { iconAction: "popup", responsibleUseAcked: false },
    });
    expect(c.responsibleUsePromptOpen.value).toBe(true);

    c.declineResponsibleUse();
    expect(c.responsibleUsePromptOpen.value).toBe(false);
    expect(c.uiSettings.value.responsibleUseAcked).toBe(false);

    const sentBefore = ports[0]?.sent.length ?? 0;
    c.requestAttach(42);
    expect(c.responsibleUsePromptOpen.value).toBe(true);
    expect(ports[0]?.sent.length).toBe(sentBefore);

    c.acceptResponsibleUse();
    expect(ports[0]?.sent.at(-1)).toEqual({ type: "ui.ackResponsibleUse", version: 1 });

    ports[0]?.receive({
      type: "ui.state",
      ui: { iconAction: "popup", responsibleUseAcked: true },
    });
    expect(c.uiSettings.value.responsibleUseAcked).toBe(true);
    expect(c.responsibleUsePromptOpen.value).toBe(false);

    c.requestAttach(42);
    expect(ports[0]?.sent.at(-1)).toEqual({ type: "attach", tabId: 42 });
    stop();
  });

  it("is unsynced until the snapshot and again after a reconnect", async () => {
    const c = await load();
    const stop = c.startClient();
    expect(c.synced.value).toBe(false);
    ports[0]?.receive(snapshot([e(1)]));
    expect(c.synced.value).toBe(true);
    ports[0]?.drop();
    expect(c.online.value).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(ports).toHaveLength(2);
    expect(c.synced.value).toBe(false);
    expect(c.history.value.ids).toEqual([]);
    ports[1]?.receive(snapshot([e(1), e(2)]));
    expect(c.synced.value).toBe(true);
    expect(c.history.value.ids).toEqual([1, 2]);
    stop();
  });

  it("a snapshot replaces the store", async () => {
    const c = await load();
    const stop = c.startClient();
    ports[0]?.receive(snapshot([e(1), e(2)]));
    ports[0]?.receive(snapshot([e(3)]));
    expect(c.history.value.ids).toEqual([3]);
    stop();
  });

  it("upserts before the snapshot apply, then the snapshot wins", async () => {
    const c = await load();
    const stop = c.startClient();
    ports[0]?.receive({ type: "history", upserts: [e(5), e(6)] });
    expect(c.history.value.ids).toEqual([5, 6]);
    ports[0]?.receive(snapshot([e(5, 200)]));
    expect(c.history.value.ids).toEqual([5]);
    expect(c.history.value.byId.get(5)?.status).toBe(200);
    stop();
  });

  it("an empty snapshot from another page's clear empties the store", async () => {
    const c = await load();
    const stop = c.startClient();
    ports[0]?.receive(snapshot([e(1), e(2)]));
    ports[0]?.receive(snapshot([]));
    expect(c.history.value.ids).toEqual([]);
    stop();
  });

  it("clearHistory sends only the clear command", async () => {
    const c = await load();
    const stop = c.startClient();
    ports[0]?.receive(snapshot([e(1)]));
    const before = ports[0]?.sent.length ?? 0;
    c.clearHistory();
    expect(c.history.value.ids).toEqual([]);
    expect(ports[0]?.sent.slice(before)).toEqual([{ type: "clearHistory" }]);
    stop();
  });

  it("surfaces and dismisses errors", async () => {
    const c = await load();
    const stop = c.startClient();
    ports[0]?.receive({ type: "error", message: "boom" });
    expect(c.lastError.value).toBe("boom");
    c.dismissError();
    expect(c.lastError.value).toBeNull();
    stop();
  });

  it("a stale port's late disconnect leaves the newer connection alone", async () => {
    const c = await load();
    c.startClient()();
    const stop = c.startClient();
    expect(ports).toHaveLength(2);
    // The first port's disconnect event arrives after the restart installed the second port.
    ports[0]?.drop();
    expect(c.online.value).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ports).toHaveLength(2);
    stop();
  });

  it("delivers repeater.result to repeater-store and fails pending sends on disconnect", async () => {
    const c = await load();
    const r = await import("./repeater-store");
    const stop = c.startClient();
    ports[0]?.receive(snapshot([]));

    const tab = r.newTab({ raw: "GET /a HTTP/1.1\r\nHost: example.com\r\n\r\n" });
    expect(r.sendActive()).toBe(true);
    expect(r.repeaterPendingIds.value.has(tab.id)).toBe(true);
    const send1 = ports[0]?.sent.at(-1);
    expect(send1?.type).toBe("repeater.send");
    if (send1?.type !== "repeater.send") throw new Error("expected repeater.send");

    ports[0]?.receive({
      type: "repeater.result",
      id: send1.id,
      result: {
        status: 200,
        statusText: "OK",
        httpVersion: "HTTP/1.1",
        headers: [],
        timings: { sentAt: 10, ms: 5 },
        size: 0,
        warnings: [],
      },
    });
    expect(r.repeaterPendingIds.value.has(tab.id)).toBe(false);
    expect(r.activeRepeaterTab()?.history).toHaveLength(1);
    expect(r.activeRepeaterTab()?.history[0]?.result.status).toBe(200);

    expect(r.sendActive()).toBe(true);
    expect(r.repeaterPendingIds.value.has(tab.id)).toBe(true);
    ports[0]?.drop();
    expect(r.repeaterPendingIds.value.has(tab.id)).toBe(false);
    expect(r.activeRepeaterTab()?.history).toHaveLength(2);
    expect(r.activeRepeaterTab()?.history[1]?.result.error).toMatch(/connection lost/i);
    stop();
  });

  describe("intercept queue messages", () => {
    const state = {
      requests: true,
      requestsPhase: "on",
      seq: 1,
      uncovered: 0,
      responses: false,
      responseMode: "off",
      scope: DEFAULT_SCOPE,
      overflow: 0,
    };
    const row = (id: string, rev = 1) => ({
      id,
      stage: "request",
      method: "GET",
      url: `https://example.com/${id}`,
      resourceType: "XHR",
      pausedAt: 0,
      rev,
      redirect: false,
      notes: [],
      setCookies: [],
      streaming: false,
      hasDraft: false,
    });
    const full = (v: number, ...ids: string[]) => ({
      type: "intercept.state",
      v,
      state,
      queue: ids.map((id) => row(id)),
    });
    const delta = (v: number, upserts: string[] = [], removed: string[] = []) => ({
      type: "intercept.delta",
      v,
      state,
      upserts: upserts.map((id) => row(id)),
      removed,
      draftOn: [],
      draftOff: [],
    });
    it("applies in-order deltas to the snapshot's queue", async () => {
      const c = await load();
      const i = await import("./intercept-state");
      const stop = c.startClient();
      ports[0]?.receive({ ...snapshot([]), intercept: { v: 1, state, queue: [row("a")] } });
      ports[0]?.receive(delta(2, ["b"]));
      ports[0]?.receive(delta(3, [], ["a"]));
      expect(i.intercept.value.queue.map((q) => q.id)).toEqual(["b"]);
      expect(ports[0]?.sent.some((m) => m.type === "intercept.resync")).toBe(false);
      stop();
    });

    it("asks for a resync once on a missed version and ignores deltas until the queue arrives", async () => {
      const c = await load();
      const i = await import("./intercept-state");
      const stop = c.startClient();
      ports[0]?.receive(full(1, "a"));
      ports[0]?.receive(delta(3, ["c"]));
      ports[0]?.receive(delta(4, ["d"]));
      expect(ports[0]?.sent.filter((m) => m.type === "intercept.resync")).toHaveLength(1);
      expect(i.intercept.value.queue.map((q) => q.id)).toEqual(["a"]);
      ports[0]?.receive(full(5, "a", "c", "d"));
      ports[0]?.receive(delta(6, ["e"]));
      expect(i.intercept.value.queue.map((q) => q.id)).toEqual(["a", "c", "d", "e"]);
      stop();
    });

    it("a delta before any queue has arrived asks for one", async () => {
      const c = await load();
      const stop = c.startClient();
      ports[0]?.receive(delta(1, ["a"]));
      expect(ports[0]?.sent.at(-1)).toEqual({ type: "intercept.resync" });
      stop();
    });

    it("starts over after a reconnect", async () => {
      const c = await load();
      const i = await import("./intercept-state");
      const stop = c.startClient();
      ports[0]?.receive(full(9, "a"));
      ports[0]?.drop();
      await vi.advanceTimersByTimeAsync(300);
      ports[1]?.receive(full(1, "z"));
      ports[1]?.receive(delta(2, ["y"]));
      expect(i.intercept.value.queue.map((q) => q.id)).toEqual(["z", "y"]);
      stop();
    });

    it("keeps a raw text reply for a queued item", async () => {
      const c = await load();
      const raw = await import("./raw-cache");
      const stop = c.startClient();
      ports[0]?.receive(full(1, "a"));
      ports[0]?.receive({
        type: "intercept.raw",
        id: "a",
        text: { id: "a", rev: 1, raw: "GET /" },
      });
      expect(raw.loadedRaw.value?.raw).toBe("GET /");
      stop();
    });

    it("history.cleared empties the history store", async () => {
      const c = await load();
      const stop = c.startClient();
      ports[0]?.receive(snapshot([e(1), e(2)]));
      ports[0]?.receive({ type: "history.cleared" });
      expect(c.history.value.ids).toEqual([]);
      stop();
    });
  });
});
