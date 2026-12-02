import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistorySummaryDto } from "../../shared/dto";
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
    ports[0]?.receive({ ...snapshot([]), ui: { iconAction: "dashboard" } });
    expect(c.uiSettings.value.iconAction).toBe("dashboard");
    ports[0]?.receive({ type: "ui.state", ui: { iconAction: "sidepanel" } });
    expect(c.uiSettings.value.iconAction).toBe("sidepanel");
    c.setIconAction("popup");
    expect(ports[0]?.sent.at(-1)).toEqual({ type: "ui.setIconAction", mode: "popup" });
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
});
