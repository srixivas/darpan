import type { Protocol } from "devtools-protocol";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SCOPE, patternsFor, type Scope } from "../../shared/filter/scope";
import { serializeRequest } from "../../shared/http";
import type { Cdp, CdpTarget } from "../session/cdp";
import { createInterceptEngine } from "./engine";
import type { PausedRecord } from "./types";

type Sent = { target: CdpTarget; method: string; params?: Record<string, unknown> };
type Handler = (t: CdpTarget, p: unknown) => void;

function harness() {
  const handlers = new Map<string, Set<Handler>>();
  const detaches = new Set<(t: CdpTarget, r: string) => void>();
  const sent: Sent[] = [];
  let respond: (s: Sent) => Promise<unknown> = () => Promise.resolve({});
  const cdp = {
    send: (target: CdpTarget, method: string, params?: Record<string, unknown>) => {
      const s: Sent = params ? { target, method, params } : { target, method };
      sent.push(s);
      return respond(s);
    },
    on: (method: string, h: Handler) => {
      const set = handlers.get(method) ?? new Set();
      handlers.set(method, set.add(h));
      return () => set.delete(h);
    },
    onDetach: (h: (t: CdpTarget, r: string) => void) => (detaches.add(h), () => detaches.delete(h)),
  } as unknown as Cdp;
  let sessions: Array<{ target: CdpTarget; type: string }> = [
    { target: { tabId: 1 }, type: "page" },
    { target: { tabId: 1, sessionId: "F" }, type: "iframe" },
    { target: { tabId: 1, sessionId: "W" }, type: "worker" },
    { target: { tabId: 1, sessionId: "SW" }, type: "service_worker" },
  ];
  const saved: PausedRecord[][] = [];
  const store = {
    load: vi.fn(() => Promise.resolve([])),
    save: vi.fn((r: PausedRecord[]) => (saved.push(r), Promise.resolve())),
  };
  const collector = { markIntercept: vi.fn() };
  const badge = vi.fn();
  let tabId: number | null = 1;
  const engine = createInterceptEngine({
    cdp,
    tabId: () => tabId,
    sessions: () => sessions,
    store,
    collector,
    badge,
    now: () => 1000,
  });
  return {
    engine,
    sent,
    saved,
    collector,
    badge,
    setRespond: (r: typeof respond) => (respond = r),
    setTab: (id: number | null) => (tabId = id),
    setSessions: (s: typeof sessions) => (sessions = s),
    clearSent: () => (sent.length = 0),
    pause: (
      o: Partial<Protocol.Fetch.RequestPausedEvent> & {
        url?: string;
        method?: string;
        headers?: Record<string, string>;
        postData?: string;
      } = {},
      target: CdpTarget = { tabId: 1 },
    ) => {
      const { url, method, headers, postData, ...rest } = o;
      const p: Protocol.Fetch.RequestPausedEvent = {
        requestId: "f1",
        networkId: "n1",
        frameId: "fr",
        resourceType: "Fetch",
        request: {
          url: url ?? "https://example.com/api",
          method: method ?? "GET",
          headers: headers ?? { Accept: "*/*" },
          initialPriority: "High",
          referrerPolicy: "no-referrer",
          ...(postData !== undefined && { postData }),
        },
        ...rest,
      };
      handlers.get("Fetch.requestPaused")?.forEach((h) => h(target, p));
    },
    emitTargetDetached: (sessionId: string) =>
      handlers.get("Target.detachedFromTarget")?.forEach((h) => h({ tabId: 1 }, { sessionId })),
    emitDetach: (target: CdpTarget) => detaches.forEach((h) => h(target, "target_closed")),
  };
}

function firstRaw(h: ReturnType<typeof harness>): string {
  const item = h.engine.queue()[0];
  if (!item) throw new Error("nothing paused");
  return serializeRequest(item.request);
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const methods = (sent: Sent[]) => sent.map((s) => s.method);
const continued = (sent: Sent[]) =>
  sent.filter((s) => s.method === "Fetch.continueRequest").map((s) => s.params?.requestId);

async function enabled(scope: Scope = DEFAULT_SCOPE) {
  const h = harness();
  await h.engine.setScope(scope);
  await h.engine.setEnabled(true);
  h.clearSent();
  return h;
}

describe("enable / disable", () => {
  it("enables Fetch on root, iframe and service worker sessions only", async () => {
    const h = harness();
    await h.engine.setEnabled(true);
    const patterns = patternsFor(DEFAULT_SCOPE, "Request");
    expect(h.sent).toEqual([
      { target: { tabId: 1 }, method: "Fetch.enable", params: { patterns } },
      { target: { tabId: 1, sessionId: "F" }, method: "Fetch.enable", params: { patterns } },
      { target: { tabId: 1, sessionId: "SW" }, method: "Fetch.enable", params: { patterns } },
    ]);
    expect(h.engine.getState()).toEqual({ requests: true, scope: DEFAULT_SCOPE });
  });

  it("childExtras enables Fetch on new iframe/SW children only while enabled", async () => {
    const h = harness();
    expect(h.engine.childExtras({ sessionId: "X", type: "iframe" })).toEqual([]);
    await h.engine.setEnabled(true);
    const patterns = patternsFor(DEFAULT_SCOPE, "Request");
    expect(h.engine.childExtras({ sessionId: "X", type: "iframe" })).toEqual([
      { method: "Fetch.enable", params: { patterns } },
    ]);
    expect(h.engine.childExtras({ sessionId: "X", type: "service_worker" })).toHaveLength(1);
    expect(h.engine.childExtras({ sessionId: "X", type: "worker" })).toEqual([]);
  });

  it("disable releases queued items first, then disables Fetch on the same sessions", async () => {
    const h = await enabled();
    h.pause();
    await h.engine.setEnabled(false);
    expect(methods(h.sent)).toEqual([
      "Fetch.continueRequest",
      "Fetch.disable",
      "Fetch.disable",
      "Fetch.disable",
    ]);
    expect(h.engine.queue()).toEqual([]);
    expect(h.engine.getState().requests).toBe(false);
  });

  it("a failing session does not stop the others", async () => {
    const h = harness();
    h.setRespond((s) =>
      s.target.sessionId === "F" ? Promise.reject(new Error("x")) : Promise.resolve({}),
    );
    await h.engine.setEnabled(true);
    expect(methods(h.sent)).toHaveLength(3);
  });

  it("a scope change while enabled re-enables with new patterns and keeps the queue", async () => {
    const h = await enabled();
    h.pause();
    const scope: Scope = { ...DEFAULT_SCOPE, resourceTypes: ["XHR"] };
    await h.engine.setScope(scope);
    expect(h.sent.filter((s) => s.method === "Fetch.enable")).toHaveLength(3);
    expect(h.sent[0]?.params).toEqual({ patterns: patternsFor(scope, "Request") });
    expect(h.engine.queue()).toHaveLength(1);
  });

  it("a scope change while disabled sends nothing", async () => {
    const h = harness();
    await h.engine.setScope({ ...DEFAULT_SCOPE, methods: ["POST"] });
    expect(h.sent).toEqual([]);
  });
});

describe("requestPaused", () => {
  it("queues in-scope requests in arrival order, persisting and badging", async () => {
    const h = await enabled();
    h.pause({ requestId: "a", networkId: "na" });
    h.pause({ requestId: "b", networkId: "nb" }, { tabId: 1, sessionId: "F" });
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:a", "F:b"]);
    expect(h.engine.queue()[0]?.pausedAt).toBe(1000);
    expect(h.sent).toEqual([]);
    await flush();
    expect(h.saved.at(-1)).toEqual([
      { fetchRequestId: "a", tabId: 1 },
      { fetchRequestId: "b", sessionId: "F", tabId: 1 },
    ]);
    expect(h.badge).toHaveBeenLastCalledWith(2);
    expect(h.collector.markIntercept).toHaveBeenCalledWith("na", { edited: false });
  });

  it("auto-continues out-of-scope requests", async () => {
    const h = await enabled({ ...DEFAULT_SCOPE, methods: ["POST"] });
    h.pause();
    expect(continued(h.sent)).toEqual(["f1"]);
    expect(h.engine.queue()).toEqual([]);
    expect(h.collector.markIntercept).not.toHaveBeenCalled();
  });

  it("auto-continues preflights", async () => {
    const h = await enabled();
    h.pause({
      method: "OPTIONS",
      resourceType: "XHR",
      headers: { "Access-Control-Request-Method": "PUT" },
    });
    expect(continued(h.sent)).toEqual(["f1"]);
  });

  it("continues response-stage pauses", async () => {
    const h = await enabled();
    h.pause({ responseStatusCode: 200 });
    h.pause({ requestId: "f2", responseErrorReason: "Failed" });
    expect(continued(h.sent)).toEqual(["f1", "f2"]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("continues pauses while disabled and pauses from other tabs", async () => {
    const h = harness();
    h.pause();
    const h2 = await enabled();
    h2.pause({}, { tabId: 9 });
    h2.setTab(null);
    h2.pause({ requestId: "f2" });
    expect(continued(h.sent)).toEqual(["f1"]);
    expect(h2.sent).toEqual([
      { target: { tabId: 9 }, method: "Fetch.continueRequest", params: { requestId: "f1" } },
      { target: { tabId: 1 }, method: "Fetch.continueRequest", params: { requestId: "f2" } },
    ]);
  });
});

describe("forward", () => {
  it("forwards unedited with a plain continue", async () => {
    const h = await enabled();
    h.pause();
    const r = await h.engine.forward("root:f1");
    expect(r).toEqual({ id: "root:f1", ok: true, warnings: [] });
    expect(h.sent).toEqual([
      { target: { tabId: 1 }, method: "Fetch.continueRequest", params: { requestId: "f1" } },
    ]);
    expect(h.engine.queue()).toEqual([]);
    await flush();
    expect(h.saved.at(-1)).toEqual([]);
    expect(h.badge).toHaveBeenLastCalledWith(0);
  });

  it("forwards an edit and marks the history entry edited", async () => {
    const h = await enabled();
    h.pause();
    const raw = firstRaw(h).replace("Accept: */*", "Accept: text/html");
    const r = await h.engine.forward("root:f1", raw);
    expect(r).toEqual({ id: "root:f1", ok: true, warnings: [] });
    expect(h.sent[0]?.params).toEqual({
      requestId: "f1",
      headers: [{ name: "Accept", value: "text/html" }],
    });
    expect(h.collector.markIntercept).toHaveBeenLastCalledWith("n1", { edited: true });
  });

  it("returns warnings from the edit", async () => {
    const h = await enabled();
    h.pause();
    const raw = firstRaw(h).replace("example.com", "localhost");
    const r = await h.engine.forward("root:f1", raw);
    expect(r.warnings).toEqual(["Host changed: request URL rewritten"]);
  });

  it("a parse error keeps the request paused", async () => {
    const h = await enabled();
    h.pause();
    const r = await h.engine.forward("root:f1", "not http");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/line 1/);
    expect(h.sent).toEqual([]);
    expect(h.engine.queue()).toHaveLength(1);
    expect((await h.engine.forward("root:f1")).ok).toBe(true);
  });

  it("falls back to a plain continue when the edited continue fails", async () => {
    const h = await enabled();
    h.pause();
    h.setRespond((s) =>
      s.params?.method ? Promise.reject(new Error("Unsafe header")) : Promise.resolve({}),
    );
    const raw = firstRaw(h).replace(/^GET/, "PUT");
    const r = await h.engine.forward("root:f1", raw);
    expect(r).toMatchObject({ ok: false, error: "Unsafe header", warnings: [] });
    expect(h.sent.map((s) => s.params)).toEqual([
      { requestId: "f1", method: "PUT", postData: "" },
      { requestId: "f1" },
    ]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("unknown or already-forwarded ids are not paused", async () => {
    const h = await enabled();
    expect(await h.engine.forward("root:nope")).toEqual({
      id: "root:nope",
      ok: false,
      warnings: [],
      error: "not paused",
    });
    h.pause();
    const [a, b] = await Promise.all([h.engine.forward("root:f1"), h.engine.forward("root:f1")]);
    expect([a.ok, b.ok]).toEqual([true, false]);
    expect(b.error).toBe("not paused");
    expect(continued(h.sent)).toEqual(["f1"]);
  });
});

describe("drop", () => {
  it("fails the request as blocked by client", async () => {
    const h = await enabled();
    h.pause();
    const r = await h.engine.drop("root:f1");
    expect(r).toEqual({ id: "root:f1", ok: true, warnings: [] });
    expect(h.sent).toEqual([
      {
        target: { tabId: 1 },
        method: "Fetch.failRequest",
        params: { requestId: "f1", errorReason: "BlockedByClient" },
      },
    ]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("falls back to continue when failRequest errors", async () => {
    const h = await enabled();
    h.pause();
    h.setRespond((s) =>
      s.method === "Fetch.failRequest" ? Promise.reject(new Error("boom")) : Promise.resolve({}),
    );
    const r = await h.engine.drop("root:f1");
    expect(r).toMatchObject({ ok: false, error: "boom" });
    expect(continued(h.sent)).toEqual(["f1"]);
  });

  it("an unknown id is not paused", async () => {
    const h = await enabled();
    expect((await h.engine.drop("x")).error).toBe("not paused");
  });
});

describe("release paths", () => {
  it("forwardAll continues everything then disables", async () => {
    const h = await enabled();
    h.pause({ requestId: "a" });
    h.pause({ requestId: "b" });
    await h.engine.forwardAll();
    expect(continued(h.sent)).toEqual(["a", "b"]);
    expect(methods(h.sent).slice(2)).toEqual(["Fetch.disable", "Fetch.disable", "Fetch.disable"]);
    expect(h.engine.getState().requests).toBe(false);
  });

  it("releaseAll continues everything and stays enabled, even if one continue fails", async () => {
    const h = await enabled();
    h.pause({ requestId: "a" });
    h.pause({ requestId: "b" });
    h.setRespond((s) =>
      s.params?.requestId === "a" ? Promise.reject(new Error("gone")) : Promise.resolve({}),
    );
    await h.engine.releaseAll("ui-disconnect");
    expect(continued(h.sent)).toEqual(["a", "b"]);
    expect(h.engine.queue()).toEqual([]);
    expect(h.engine.getState().requests).toBe(true);
  });

  it("removes items of a detached child session", async () => {
    const h = await enabled();
    h.pause({ requestId: "a" });
    h.pause({ requestId: "b" }, { tabId: 1, sessionId: "F" });
    h.emitTargetDetached("F");
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:a"]);
    h.pause({ requestId: "c" }, { tabId: 1, sessionId: "SW" });
    h.emitDetach({ tabId: 1, sessionId: "SW" });
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:a"]);
  });

  it("clears the queue and store when the root debugger detaches", async () => {
    const h = await enabled();
    h.pause();
    h.emitDetach({ tabId: 9 });
    expect(h.engine.queue()).toHaveLength(1);
    h.emitDetach({ tabId: 1 });
    expect(h.engine.queue()).toEqual([]);
    await flush();
    expect(h.saved.at(-1)).toEqual([]);
    expect(h.badge).toHaveBeenLastCalledWith(0);
    expect(h.sent).toEqual([]);
  });

  it("notifies listeners on queue changes", async () => {
    const h = await enabled();
    const l = vi.fn();
    const off = h.engine.onChange(l);
    h.pause();
    expect(l).toHaveBeenCalledTimes(1);
    off();
    await h.engine.forward("root:f1");
    expect(l).toHaveBeenCalledTimes(1);
  });
});
