import type { Protocol } from "devtools-protocol";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SCOPE, patternsFor, type Scope } from "../../shared/filter/scope";
import {
  base64ToBytes,
  bytesToBase64,
  serializeRequest,
  serializeResponse,
  utf8Decode,
  utf8Encode,
} from "../../shared/http";
import { CdpTimeoutError, type Cdp, type CdpTarget } from "../session/cdp";
import type { DarpanPlugin } from "../../shared/plugin/types";
import { PLUGIN_API_VERSION } from "../../shared/plugin/types";
import { createPluginHost } from "../plugins/host";
import { COMPRESSED_NOT_LOADED } from "../../shared/lazy-body";
import { createInterceptEngine } from "./engine";
import type { PausedRecord } from "./types";

type Sent = { target: CdpTarget; method: string; params?: Record<string, unknown> };
type Handler = (t: CdpTarget, p: unknown) => void;

function harness(
  opts: {
    persisted?: PausedRecord[];
    badge?: (n: number) => void;
    plugins?: NonNullable<Parameters<typeof createInterceptEngine>[0]["plugins"]>;
  } = {},
) {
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
    load: vi.fn(() => Promise.resolve(opts.persisted ?? [])),
    save: vi.fn((r: PausedRecord[]) => (saved.push(r), Promise.resolve())),
  };
  const collector = {
    markIntercept: vi.fn(),
    pendingResponseExtra: vi.fn(
      (): { headers: Record<string, string>; statusCode: number } | undefined => undefined,
    ),
    initiatorFor: vi.fn(() => undefined),
    onInitiator: vi.fn(() => () => undefined),
  };
  const badge = vi.fn(opts.badge ?? (() => undefined));
  const log = vi.fn();
  let tabId: number | null = 1;
  const engine = createInterceptEngine({
    cdp,
    tabId: () => tabId,
    sessions: () => sessions,
    store,
    collector,
    badge,
    log,
    now: () => 1000,
    writeIntervalMs: 0,
    ...(opts.plugins && { plugins: opts.plugins }),
  });
  return {
    engine,
    sent,
    saved,
    collector,
    badge,
    log,
    store,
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
  await h.engine.recover(1);
  await h.engine.setScope(scope);
  await h.engine.setEnabled(true);
  h.clearSent();
  return h;
}

describe("enable / disable", () => {
  it("enables Fetch on root, iframe and service worker sessions only", async () => {
    const h = harness();
    await h.engine.recover(1);
    h.clearSent();
    await h.engine.setEnabled(true);
    const patterns = patternsFor(DEFAULT_SCOPE, "Request");
    expect(h.sent).toEqual([
      { target: { tabId: 1 }, method: "Fetch.enable", params: { patterns } },
      { target: { tabId: 1, sessionId: "F" }, method: "Fetch.enable", params: { patterns } },
      { target: { tabId: 1, sessionId: "SW" }, method: "Fetch.enable", params: { patterns } },
    ]);
    expect(h.engine.getState()).toMatchObject({
      requests: true,
      requestsPhase: "on",
      responses: false,
      responseMode: "marked",
      scope: DEFAULT_SCOPE,
      overflow: 0,
    });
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

  it("a failing child leaves the enable on, reports it uncovered and keeps the others", async () => {
    const h = harness();
    await h.engine.recover(1);
    h.clearSent();
    h.setRespond((s) =>
      s.target.sessionId === "F" ? Promise.reject(new Error("x")) : Promise.resolve({}),
    );
    await h.engine.setEnabled(true);
    expect(methods(h.sent)).toEqual(Array(3).fill("Fetch.enable"));
    expect(h.engine.getState()).toMatchObject({
      requests: true,
      requestsPhase: "on",
      uncovered: 1,
    });
    expect(h.engine.getState().requestsError).toBeUndefined();
    expect(h.log).toHaveBeenCalledWith(expect.stringContaining("iframe"), expect.any(Error));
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
    expect(h.collector.markIntercept).toHaveBeenCalledWith("na", {});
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
    expect(h.sent.map((s) => [s.method, s.params?.requestId])).toEqual([
      ["Fetch.continueResponse", "f1"],
      ["Fetch.continueRequest", "f2"],
    ]);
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
    await h.engine.releaseAll();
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

const ENABLE3 = ["Fetch.enable", "Fetch.enable", "Fetch.enable"];
const DISABLE3 = ["Fetch.disable", "Fetch.disable", "Fetch.disable"];

describe("serialized toggles", () => {
  it("off then on with an empty queue ends enabled on the wire", async () => {
    const h = await enabled();
    await Promise.all([h.engine.setEnabled(false), h.engine.setEnabled(true)]);
    expect(methods(h.sent)).toEqual([...DISABLE3, ...ENABLE3]);
    expect(h.engine.getState().requests).toBe(true);
  });

  it("off then on with a queued item releases it, then ends enabled", async () => {
    const h = await enabled();
    h.pause();
    await Promise.all([h.engine.setEnabled(false), h.engine.setEnabled(true)]);
    expect(methods(h.sent)).toEqual(["Fetch.continueRequest", ...DISABLE3, ...ENABLE3]);
    expect(h.engine.getState().requests).toBe(true);
    expect(h.engine.queue()).toEqual([]);
  });

  it("forwardAll racing an enable keeps the wire and state in step", async () => {
    const h = await enabled();
    h.pause();
    await Promise.all([h.engine.forwardAll(), h.engine.setEnabled(true)]);
    expect(methods(h.sent)).toEqual(["Fetch.continueRequest", ...DISABLE3, ...ENABLE3]);
    expect(h.engine.getState().requests).toBe(true);
  });

  it("a scope change queued behind a disable does not re-enable", async () => {
    const h = await enabled();
    await Promise.all([
      h.engine.setEnabled(false),
      h.engine.setScope({ ...DEFAULT_SCOPE, methods: ["POST"] }),
    ]);
    expect(methods(h.sent)).toEqual(DISABLE3);
  });
});

describe("recover", () => {
  const old: PausedRecord[] = [
    { fetchRequestId: "old", tabId: 1 },
    { fetchRequestId: "old2", sessionId: "F", tabId: 1 },
  ];

  it("continues persisted pauses, disables Fetch as a backstop and clears the store", async () => {
    const h = harness({ persisted: old });
    await h.engine.recover(1);
    expect(h.sent.map((s) => [s.target.sessionId ?? "root", s.method])).toEqual([
      ["root", "Fetch.continueRequest"],
      ["F", "Fetch.continueRequest"],
      ["root", "Fetch.disable"],
      ["F", "Fetch.disable"],
    ]);
    await flush();
    expect(h.saved.at(-1)).toEqual([]);
    await h.engine.recover(1);
    expect(h.sent).toHaveLength(4);
  });

  it("enable before recover still recovers first and never wipes a live record", async () => {
    const h = harness({ persisted: old });
    await h.engine.setEnabled(true);
    expect(methods(h.sent)).toEqual([
      "Fetch.continueRequest",
      "Fetch.continueRequest",
      "Fetch.disable",
      "Fetch.disable",
      ...ENABLE3,
    ]);
    h.pause({ requestId: "live" });
    await h.engine.recover(1);
    expect(h.sent).toHaveLength(7);
    await flush();
    expect(h.saved.at(-1)).toEqual([{ fetchRequestId: "live", tabId: 1 }]);
    expect(h.saved.flat().some((r) => r.fetchRequestId === "old")).toBe(false);
  });

  it("a recover that finds interception enabled releases, backstops and re-enables", async () => {
    const h = harness({ persisted: old });
    h.setTab(null);
    await h.engine.setEnabled(true);
    h.setTab(1);
    h.pause({ requestId: "live" });
    h.clearSent();
    await h.engine.recover(1);
    expect(continued(h.sent)).toEqual(["live", "old", "old2"]);
    expect(methods(h.sent).slice(3)).toEqual(["Fetch.disable", "Fetch.disable", ...ENABLE3]);
    expect(h.engine.queue()).toEqual([]);
    expect(h.engine.getState().requests).toBe(true);
  });

  it("a failing store load still lets recovery and enable proceed", async () => {
    const h = harness();
    h.store.load.mockImplementationOnce(() => Promise.reject(new Error("quota")));
    await h.engine.setEnabled(true);
    expect(h.engine.getState().requests).toBe(true);
  });
});

describe("hardening", () => {
  it("clears a stale badge at creation", () => {
    const h = harness();
    expect(h.badge).toHaveBeenCalledWith(0);
  });

  it("a throwing badge does not stop queueing or listeners", async () => {
    const h = harness({
      badge: () => {
        throw new Error("no action");
      },
    });
    await h.engine.recover(1);
    await h.engine.setEnabled(true);
    const l = vi.fn();
    h.engine.onChange(l);
    h.pause();
    expect(h.engine.queue()).toHaveLength(1);
    expect(l).toHaveBeenCalled();
  });

  it("a failure while queueing falls back to a plain continue", async () => {
    const h = await enabled();
    h.collector.markIntercept.mockImplementationOnce(() => {
      throw new Error("bad");
    });
    h.pause();
    expect(continued(h.sent)).toEqual(["f1"]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("logs a failed auto-continue with the method only", async () => {
    const h = harness();
    const err = new Error("gone");
    h.setRespond(() => Promise.reject(err));
    h.pause({ url: "https://example.com/secret?token=1" });
    await flush();
    expect(h.log).toHaveBeenCalledWith("auto-continue failed: Fetch.continueRequest", err);
    expect(JSON.stringify(h.log.mock.calls[0]?.[0])).not.toContain("secret");
  });

  it("reports both errors when the fallback continue also fails", async () => {
    const h = await enabled();
    h.pause();
    h.setRespond((s) => Promise.reject(new Error(s.params?.method ? "Unsafe" : "Detached")));
    const r = await h.engine.forward("root:f1", firstRaw(h).replace(/^GET/, "PUT"));
    expect(r.error).toBe("Unsafe; fallback continue failed: Detached (request may still be held)");
    expect(h.engine.queue()).toEqual([]);
  });

  it("reports a failed unedited forward as possibly still held", async () => {
    const h = await enabled();
    h.pause();
    h.setRespond(() => Promise.reject(new Error("Detached")));
    const r = await h.engine.forward("root:f1");
    expect(r.error).toBe("continue failed: Detached (request may still be held)");
  });
});

describe("bulk", () => {
  it("forwardMany returns a result per id", async () => {
    const h = await enabled();
    h.pause({ requestId: "a" });
    h.pause({ requestId: "b" });
    const r = await h.engine.forwardMany(["root:a", "root:x", "root:b"]);
    expect(r.map((x) => [x.id, x.ok])).toEqual([
      ["root:a", true],
      ["root:x", false],
      ["root:b", true],
    ]);
    expect(continued(h.sent)).toEqual(["a", "b"]);
  });

  it("dropMany fails each request", async () => {
    const h = await enabled();
    h.pause({ requestId: "a" });
    h.pause({ requestId: "b" });
    const r = await h.engine.dropMany(["root:a", "root:b"]);
    expect(r.every((x) => x.ok)).toBe(true);
    expect(methods(h.sent)).toEqual(["Fetch.failRequest", "Fetch.failRequest"]);
    expect(h.engine.queue()).toEqual([]);
  });
});

const RESP_PATTERNS = patternsFor(DEFAULT_SCOPE, "Response");
const respond200 = (s: Sent) =>
  Promise.resolve(
    s.method === "Fetch.getResponseBody" ? { body: '{"a":1}', base64Encoded: false } : {},
  );
const responsePause = (o: Partial<Protocol.Fetch.RequestPausedEvent> = {}) => ({
  responseStatusCode: 200,
  responseStatusText: "OK",
  responseHeaders: [
    { name: "Content-Type", value: "application/json" },
    { name: "Content-Length", value: "27" },
  ],
  ...o,
});

async function withResponses(plugins?: NonNullable<Parameters<typeof harness>[0]>["plugins"]) {
  const h = harness(plugins ? { plugins } : {});
  h.setRespond(respond200);
  await h.engine.recover(1);
  await h.engine.setResponses(true);
  h.clearSent();
  return h;
}

describe("response interception", () => {
  it("global: enables Response patterns and queues in-scope responses with their body", async () => {
    const h = harness();
    h.setRespond(respond200);
    await h.engine.recover(1);
    h.clearSent();
    await h.engine.setResponses(true);
    expect(h.sent[0]).toEqual({
      target: { tabId: 1 },
      method: "Fetch.enable",
      params: { patterns: RESP_PATTERNS },
    });
    expect(h.engine.getState()).toMatchObject({ requests: false, responses: true });
    h.clearSent();
    h.pause();
    expect(continued(h.sent)).toEqual(["f1"]);
    h.pause(responsePause());
    const [item] = h.engine.queue();
    expect(item).toMatchObject({ id: "root:f1:response", stage: "response" });
    expect(item?.response?.body?.unavailable).toBe("loading");
    await flush();
    expect(h.engine.queue()[0]?.response?.body).toEqual({ base64: "eyJhIjoxfQ==" });
    expect(h.collector.markIntercept).toHaveBeenCalledWith("n1", {});
    expect(h.saved.at(-1)).toEqual([{ fetchRequestId: "f1", tabId: 1, stage: "response" }]);
  });

  it("combines Request and Response patterns", async () => {
    const h = await withResponses();
    await h.engine.setEnabled(true);
    expect(h.sent[0]?.params).toEqual({
      patterns: [...patternsFor(DEFAULT_SCOPE, "Request"), ...RESP_PATTERNS],
    });
    expect(h.engine.childExtras({ sessionId: "X", type: "iframe" })[0]?.params).toEqual({
      patterns: [...patternsFor(DEFAULT_SCOPE, "Request"), ...RESP_PATTERNS],
    });
  });

  it("per request (marked mode): only the flagged request's response pauses", async () => {
    const h = await enabled();
    await h.engine.setResponses(false, "marked");
    expect(h.engine.getState()).toMatchObject({
      requests: true,
      responses: false,
      responseMode: "marked",
    });
    h.clearSent();
    h.setRespond(respond200);
    h.pause({ requestId: "a" });
    const r = await h.engine.forward("root:a", undefined, { interceptResponse: true });
    expect(r.ok).toBe(true);
    expect(h.sent).toEqual([
      {
        target: { tabId: 1 },
        method: "Fetch.continueRequest",
        params: { requestId: "a", interceptResponse: true },
      },
    ]);
    h.clearSent();
    h.pause(responsePause({ requestId: "b" }));
    h.pause(responsePause({ requestId: "a" }));
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:a:response"]);
    expect(h.sent[0]).toMatchObject({
      method: "Fetch.continueResponse",
      params: { requestId: "b" },
    });
    await h.engine.forward("root:a:response");
    h.clearSent();
    h.pause(responsePause({ requestId: "a" }));
    expect(methods(h.sent)).toEqual(["Fetch.continueResponse"]);
  });

  it("responseMode off ignores interceptResponse on forward and forgets pending flags", async () => {
    const h = await enabled();
    await h.engine.setResponses(false, "off");
    h.clearSent();
    h.pause({ requestId: "a" });
    await h.engine.forward("root:a", undefined, { interceptResponse: true });
    expect(h.sent).toEqual([
      {
        target: { tabId: 1 },
        method: "Fetch.continueRequest",
        params: { requestId: "a" },
      },
    ]);
    h.clearSent();
    h.pause(responsePause({ requestId: "a" }));
    expect(h.engine.queue()).toEqual([]);
    expect(methods(h.sent)).toEqual(["Fetch.continueResponse"]);

    // Switching from marked to off forgets earlier flags and releases paused responses.
    await h.engine.setResponses(false, "marked");
    h.pause({ requestId: "b" });
    await h.engine.forward("root:b", undefined, { interceptResponse: true });
    h.pause({ requestId: "c" });
    await h.engine.forward("root:c", undefined, { interceptResponse: true });
    h.pause(responsePause({ requestId: "b" }));
    await flush();
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:b:response"]);
    h.clearSent();
    await h.engine.setResponses(false, "off");
    expect(methods(h.sent)).toEqual(["Fetch.continueResponse"]);
    expect(h.engine.queue()).toEqual([]);
    h.clearSent();
    h.pause(responsePause({ requestId: "c" }));
    expect(methods(h.sent)).toEqual(["Fetch.continueResponse"]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("an edited forward with interceptResponse carries both in marked mode", async () => {
    const h = await enabled();
    await h.engine.setResponses(false, "marked");
    h.clearSent();
    h.pause();
    await h.engine.forward("root:f1", firstRaw(h).replace(/^GET/, "PUT"), {
      interceptResponse: true,
    });
    expect(h.sent[0]?.params).toEqual({
      requestId: "f1",
      method: "PUT",
      postData: "",
      interceptResponse: true,
    });
  });

  it("forwarding an edited response fulfils it and marks the entry", async () => {
    const h = await withResponses();
    h.pause(responsePause());
    await flush();
    h.clearSent();
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    const raw = serializeResponse(item.response).replace('{"a":1}', '{"a":2}');
    const r = await h.engine.forward(item.id, raw);
    expect(r).toEqual({ id: "root:f1:response", ok: true, warnings: [] });
    expect(h.sent).toEqual([
      {
        target: { tabId: 1 },
        method: "Fetch.fulfillRequest",
        params: {
          requestId: "f1",
          responseCode: 200,
          responsePhrase: "OK",
          responseHeaders: [
            { name: "Content-Type", value: "application/json" },
            { name: "Content-Length", value: "7" },
          ],
          body: "eyJhIjoyfQ==",
        },
      },
    ]);
    expect(h.collector.markIntercept).toHaveBeenLastCalledWith("n1", { responseEdited: true });
    expect(h.engine.queue()).toEqual([]);
  });

  it("a compressed response of unknown size is queued unread; headers and status still edit", async () => {
    const h = await withResponses();
    h.pause(
      responsePause({
        responseHeaders: [
          { name: "Content-Type", value: "text/plain" },
          { name: "Content-Encoding", value: "gzip" },
        ],
      }),
    );
    await flush();
    expect(methods(h.sent)).not.toContain("Fetch.getResponseBody");
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    expect(item.response.body).toEqual({
      base64: "",
      unavailable: COMPRESSED_NOT_LOADED,
    });
    expect(item.readPending).toBeUndefined();
    h.clearSent();
    const raw = serializeResponse(item.response).replace("200 OK", "404 Not Found");
    const r = await h.engine.forward(item.id, raw);
    expect(r.ok).toBe(true);
    // No body to send, so the edit goes out as continueResponse with the original body.
    expect(h.sent[0]).toMatchObject({
      method: "Fetch.continueResponse",
      params: { requestId: "f1", responseCode: 404 },
    });
  });

  describe("a compressed response, left unread until asked for", () => {
    const gzip = (extra: Array<{ name: string; value: string }> = []) =>
      responsePause({
        responseHeaders: [
          { name: "Content-Type", value: "application/json" },
          { name: "Content-Encoding", value: "gzip" },
          { name: "Transfer-Encoding", value: "chunked" },
          ...extra,
        ],
      });
    const decoded = (n: number) => bytesToBase64(utf8Encode(`{"a":"${"x".repeat(n)}"}`));
    const serve = (h: Awaited<ReturnType<typeof withResponses>>, base64: string) =>
      h.setRespond((s) =>
        Promise.resolve(
          s.method === "Fetch.getResponseBody" ? { body: base64, base64Encoded: true } : {},
        ),
      );

    it("continues untouched when forwarded unopened: nothing read, nothing rewritten", async () => {
      const h = await withResponses();
      h.pause(gzip());
      await flush();
      expect(methods(h.sent)).toEqual([]);
      h.clearSent();
      await h.engine.forward("root:f1:response");
      expect(h.sent).toEqual([
        { target: { tabId: 1 }, method: "Fetch.continueResponse", params: { requestId: "f1" } },
      ]);
    });

    it("Load body reads it with getResponseBody; unedited it still continues unmodified", async () => {
      const h = await withResponses();
      serve(h, decoded(3));
      h.pause(gzip());
      await flush();
      expect(await h.engine.loadBody("root:f1:response")).toBeUndefined();
      await flush();
      expect(methods(h.sent)).toEqual(["Fetch.getResponseBody"]);
      const item = h.engine.queue()[0];
      expect(item?.response?.body).toEqual({ base64: decoded(3) });
      h.clearSent();
      await h.engine.forward(item?.id ?? "");
      expect(h.sent).toEqual([
        { target: { tabId: 1 }, method: "Fetch.continueResponse", params: { requestId: "f1" } },
      ]);
    });

    it("an edit after Load body is fulfilled decoded, with matching framing", async () => {
      const h = await withResponses();
      serve(h, decoded(3));
      h.pause(gzip());
      await flush();
      await h.engine.loadBody("root:f1:response");
      await flush();
      const item = h.engine.queue()[0];
      if (!item?.response) throw new Error("no response");
      h.clearSent();
      await h.engine.forward(item.id, serializeResponse(item.response).replace("xxx", "edited"));
      expect(methods(h.sent)).toEqual(["Fetch.fulfillRequest"]);
      const params = h.sent[0]?.params as {
        responseHeaders: Array<{ name: string; value: string }>;
        body: string;
      };
      const names = params.responseHeaders.map((x) => x.name.toLowerCase());
      expect(names).not.toContain("content-encoding");
      expect(names).not.toContain("transfer-encoding");
      const body = utf8Decode(base64ToBytes(params.body)) ?? "";
      expect(body).toBe('{"a":"edited"}');
      expect(params.responseHeaders.find((x) => x.name === "Content-Length")?.value).toBe(
        String(body.length),
      );
    });

    it("a body over the edit cap is shown as too large and continues unmodified, never failed", async () => {
      const h = await withResponses();
      serve(h, bytesToBase64(new Uint8Array(11 * 1024 * 1024).fill(120)));
      h.pause(gzip());
      await flush();
      await h.engine.loadBody("root:f1:response");
      await flush();
      const item = h.engine.queue()[0];
      expect(item?.response?.body?.unavailable).toMatch(/^too large to edit \(\d+ bytes\)$/);
      h.clearSent();
      await h.engine.forward(item?.id ?? "");
      expect(methods(h.sent)).toEqual(["Fetch.continueResponse"]);
    });

    it("a marked response has its compressed body read without asking", async () => {
      const h = await enabled();
      await h.engine.setResponses(false, "marked");
      h.setRespond((s) =>
        Promise.resolve(
          s.method === "Fetch.getResponseBody" ? { body: decoded(3), base64Encoded: true } : {},
        ),
      );
      h.pause();
      await h.engine.forward("root:f1", undefined, { interceptResponse: true });
      h.pause(gzip());
      await flush();
      expect(methods(h.sent)).toContain("Fetch.getResponseBody");
      expect(h.engine.queue()[0]?.response?.body).toEqual({ base64: decoded(3) });
    });

    it("refuses a load when the memory budget is spent, and the response still continues", async () => {
      const h = await withResponses();
      serve(h, bytesToBase64(new Uint8Array(9 * 1024 * 1024).fill(120)));
      const ids: string[] = [];
      for (let n = 0; n < 8; n++) {
        h.pause({ ...gzip(), requestId: `f${n}` });
        ids.push(`root:f${n}:response`);
      }
      await flush();
      const results: Array<string | undefined> = [];
      for (const id of ids) {
        results.push(await h.engine.loadBody(id));
        await flush();
      }
      expect(results.slice(0, 6).every((r) => r === undefined)).toBe(true);
      expect(results.at(-1)).toMatch(/too many response bodies/);
      h.clearSent();
      await h.engine.forward(ids.at(-1) ?? "");
      expect(methods(h.sent)).toEqual(["Fetch.continueResponse"]);
    });

    it("HEAD and 204 responses advertising an encoding have no body to load", async () => {
      const h = await withResponses();
      h.pause({ ...gzip(), method: "HEAD" });
      await flush();
      expect(h.engine.queue()[0]?.response?.body).toEqual({ base64: "" });
      expect(await h.engine.loadBody("root:f1:response")).toMatch(/can't be loaded/);
    });

    it("refuses Load body for an item that was never deferred", async () => {
      const h = await withResponses();
      h.pause(responsePause());
      await flush();
      expect(await h.engine.loadBody("root:f1:response")).toMatch(/can't be loaded/);
      expect(await h.engine.loadBody("root:nope:response")).toMatch(/can't be loaded/);
    });
  });

  it("an unedited response continues with continueResponse", async () => {
    const h = await withResponses();
    h.pause(responsePause());
    await flush();
    h.clearSent();
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    await h.engine.forward(item.id, serializeResponse(item.response));
    expect(methods(h.sent)).toEqual(["Fetch.continueResponse"]);
  });

  it("a 3xx is queued without a body fetch and rejects a Location edit", async () => {
    const h = await withResponses();
    h.pause(
      responsePause({
        responseStatusCode: 302,
        responseStatusText: "Found",
        responseHeaders: [{ name: "Location", value: "/a" }],
      }),
    );
    await flush();
    expect(methods(h.sent)).toEqual([]);
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    expect(item.redirect).toBe(true);
    const r = await h.engine.forward(item.id, serializeResponse(item.response).replace("/a", "/b"));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/original redirect/);
    expect(h.engine.queue()).toHaveLength(1);
  });

  it("drops a response with failRequest", async () => {
    const h = await withResponses();
    h.pause(responsePause());
    await flush();
    h.clearSent();
    await h.engine.drop("root:f1:response");
    expect(methods(h.sent)).toEqual(["Fetch.failRequest"]);
  });

  it("a failing fulfil falls back to continueResponse", async () => {
    const h = await withResponses();
    h.pause(responsePause());
    await flush();
    h.setRespond((s) =>
      s.method === "Fetch.fulfillRequest" ? Promise.reject(new Error("bad")) : Promise.resolve({}),
    );
    h.clearSent();
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    const r = await h.engine.forward(
      item.id,
      serializeResponse(item.response).replace("200 OK", "500 X"),
    );
    expect(r).toMatchObject({ ok: false, error: "bad" });
    expect(methods(h.sent)).toEqual(["Fetch.fulfillRequest", "Fetch.continueResponse"]);
  });

  it("releaseAll and forwardAll cover both stages and clear response flags", async () => {
    const h = await withResponses();
    await h.engine.setEnabled(true);
    h.pause({ requestId: "q" });
    h.pause(responsePause({ requestId: "r" }));
    await flush();
    h.clearSent();
    await h.engine.forwardAll();
    expect(methods(h.sent).slice(0, 2).sort()).toEqual([
      "Fetch.continueRequest",
      "Fetch.continueResponse",
    ]);
    expect(h.engine.getState()).toMatchObject({ requests: false, responses: true });
    expect(h.sent.at(-1)?.params).toEqual({ patterns: RESP_PATTERNS });
  });

  it("turning responses off releases only response items", async () => {
    const h = await withResponses();
    await h.engine.setEnabled(true);
    h.pause({ requestId: "q" });
    h.pause(responsePause({ requestId: "r" }));
    await flush();
    h.clearSent();
    await h.engine.setResponses(false);
    expect(methods(h.sent)[0]).toBe("Fetch.continueResponse");
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:q"]);
    expect(h.sent.at(-1)?.params).toEqual({ patterns: patternsFor(DEFAULT_SCOPE, "Request") });
  });

  it("switching from all to marked disables Response patterns and releases queued responses", async () => {
    const h = await withResponses();
    await h.engine.setEnabled(true);
    h.pause({ requestId: "q" });
    h.pause(responsePause({ requestId: "r" }));
    await flush();
    h.clearSent();
    await h.engine.setResponses(false, "marked");
    expect(methods(h.sent)[0]).toBe("Fetch.continueResponse");
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:q"]);
    expect(h.engine.getState()).toMatchObject({
      requests: true,
      responses: false,
      responseMode: "marked",
    });
    expect(h.sent.at(-1)?.params).toEqual({ patterns: patternsFor(DEFAULT_SCOPE, "Request") });
  });

  it("a flag is forgotten when its session detaches or everything is released", async () => {
    const h = await enabled();
    await h.engine.setResponses(false, "marked");
    h.pause({ requestId: "a" }, { tabId: 1, sessionId: "F" });
    await h.engine.forward("F:a", undefined, { interceptResponse: true });
    h.emitTargetDetached("F");
    h.pause({ requestId: "b" });
    await h.engine.forward("root:b", undefined, { interceptResponse: true });
    await h.engine.releaseAll();
    h.clearSent();
    h.pause(responsePause({ requestId: "a" }), { tabId: 1, sessionId: "F" });
    h.pause(responsePause({ requestId: "b" }));
    expect(h.engine.queue()).toEqual([]);
    expect(methods(h.sent)).toEqual(["Fetch.continueResponse", "Fetch.continueResponse"]);
  });

  it("a forward waits for a running body read, then releases normally", async () => {
    const h = await withResponses();
    let resolveBody: (v: unknown) => void = () => undefined;
    h.setRespond((s) =>
      s.method === "Fetch.getResponseBody"
        ? new Promise((r) => (resolveBody = r))
        : Promise.resolve({}),
    );
    h.pause(responsePause());
    const pending = h.engine.forward("root:f1:response");
    await flush();
    expect(methods(h.sent)).toEqual(["Fetch.getResponseBody"]);
    resolveBody({ body: "x", base64Encoded: false });
    expect((await pending).ok).toBe(true);
    expect(methods(h.sent)).toEqual(["Fetch.getResponseBody", "Fetch.continueResponse"]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("a forward cancels a hanging response-stage plugin hook and releases at once", async () => {
    const hanging: DarpanPlugin = {
      id: "hang",
      apiVersion: PLUGIN_API_VERSION,
      name: "hang",
      onPauseTransform: () => new Promise(() => undefined),
    };
    const h = await withResponses(createPluginHost([hanging], { timeoutMs: 60_000 }));
    h.pause(responsePause());
    await flush();
    const out = await h.engine.forward("root:f1:response");
    expect(out.ok).toBe(true);
    expect(methods(h.sent)).toEqual(["Fetch.getResponseBody", "Fetch.continueResponse"]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("a plugin that throws on a response leaves it releasable", async () => {
    const bad: DarpanPlugin = {
      id: "bad",
      apiVersion: PLUGIN_API_VERSION,
      name: "bad",
      onPauseTransform: () =>
        new Proxy(
          {},
          {
            ownKeys: () => {
              throw new Error("hostile");
            },
          },
        ),
    };
    const h = await withResponses(createPluginHost([bad]));
    h.pause(responsePause());
    await flush();
    expect((await h.engine.forward("root:f1:response")).ok).toBe(true);
    expect(h.engine.queue()).toEqual([]);
  });

  it("persists the recovery record before starting a response body read", async () => {
    const h = await withResponses();
    await flush();
    let saved!: () => void;
    h.store.save.mockImplementationOnce(() => new Promise<void>((resolve) => (saved = resolve)));
    h.pause(responsePause());
    await flush();
    expect(methods(h.sent)).not.toContain("Fetch.getResponseBody");
    expect(h.engine.queue()[0]?.readPending).toBe(true);
    saved();
    await flush();
    expect(methods(h.sent)).toContain("Fetch.getResponseBody");
  });

  it("does not read a body when its recovery record cannot be saved", async () => {
    const h = await withResponses();
    await flush();
    h.store.save.mockRejectedValueOnce(new Error("quota"));
    h.pause(responsePause());
    await flush();
    expect(methods(h.sent)).not.toContain("Fetch.getResponseBody");
    expect(h.engine.queue()[0]?.response?.body?.unavailable).toMatch(/could not be saved/);
    expect(h.engine.queue()[0]?.readPending).toBeUndefined();
  });

  it("recovers a persisted response-stage pause with continueResponse", async () => {
    const h = harness({ persisted: [{ fetchRequestId: "r", tabId: 1, stage: "response" }] });
    await h.engine.recover(1);
    expect(methods(h.sent)).toEqual(["Fetch.continueResponse", "Fetch.disable"]);
  });
});

const stuckRead = (s: Sent) =>
  s.method === "Fetch.getResponseBody"
    ? Promise.reject(new CdpTimeoutError("Fetch.getResponseBody", 5000))
    : Promise.resolve({});

describe("stuck body reads and streams", () => {
  it("a stuck read makes every unedited release a failRequest, persisted for recovery", async () => {
    const h = await withResponses();
    h.setRespond(stuckRead);
    h.pause(responsePause());
    await flush();
    const item = h.engine.queue()[0];
    expect(item?.mustTerminate).toBe(true);
    expect(item?.response?.body?.unavailable).toBe("body read timed out");
    expect(h.saved.at(-1)).toEqual([
      { fetchRequestId: "f1", tabId: 1, stage: "response", terminate: true },
    ]);
    h.clearSent();
    const r = await h.engine.forward("root:f1:response");
    expect(r).toEqual({
      id: "root:f1:response",
      ok: false,
      warnings: [],
      error: "streaming response could not be held; dropped",
    });
    expect(methods(h.sent)).toEqual(["Fetch.failRequest"]);
  });

  it("releaseAll and setResponses(false) fail stuck items too", async () => {
    const h = await withResponses();
    h.setRespond(stuckRead);
    h.pause(responsePause({ requestId: "a" }));
    h.pause(responsePause({ requestId: "b" }));
    await flush();
    h.clearSent();
    await h.engine.releaseAll();
    expect(methods(h.sent)).toEqual(["Fetch.failRequest", "Fetch.failRequest"]);
    h.pause(responsePause({ requestId: "c" }));
    await flush();
    h.clearSent();
    await h.engine.setResponses(false);
    expect(methods(h.sent)[0]).toBe("Fetch.failRequest");
  });

  it("an edited stuck response is fulfilled with an empty body", async () => {
    const h = await withResponses();
    h.setRespond(stuckRead);
    h.pause(responsePause());
    await flush();
    h.clearSent();
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    const r = await h.engine.forward(
      item.id,
      serializeResponse(item.response).replace("200 OK", "503 Busy"),
    );
    expect(r.ok).toBe(true);
    expect(h.sent[0]).toMatchObject({
      method: "Fetch.fulfillRequest",
      params: { responseCode: 503, body: "" },
    });
  });

  it("never reads an event stream and continues it normally", async () => {
    const h = await withResponses();
    h.pause(
      responsePause({
        responseHeaders: [{ name: "Content-Type", value: "text/event-stream" }],
      }),
    );
    await flush();
    expect(methods(h.sent)).toEqual([]);
    expect(h.engine.queue()[0]?.response?.body?.unavailable).toMatch(/streaming/);
    expect(h.engine.queue()[0]?.mustTerminate).toBeUndefined();
    await h.engine.forward("root:f1:response");
    expect(methods(h.sent)).toEqual(["Fetch.continueResponse"]);
  });
});

describe("response details", () => {
  it("shows the original Set-Cookie lines from ExtraInfo", async () => {
    const h = await withResponses();
    h.collector.pendingResponseExtra.mockReturnValue({
      headers: { "Set-Cookie": "a=1\nb=2; HttpOnly" },
      statusCode: 200,
    });
    h.pause(responsePause());
    expect(h.collector.pendingResponseExtra).toHaveBeenCalledWith("n1", 200);
    expect(h.engine.queue()[0]?.setCookies).toEqual(["a=1", "b=2; HttpOnly"]);
  });

  it("marks the response edited before the fulfil is sent", async () => {
    const h = await withResponses();
    h.pause(responsePause());
    await flush();
    let markedFirst = false;
    h.setRespond((s) => {
      if (s.method === "Fetch.fulfillRequest") {
        markedFirst = h.collector.markIntercept.mock.calls.some(
          (c) => (c[1] as { responseEdited?: boolean }).responseEdited,
        );
      }
      return Promise.resolve({});
    });
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    await h.engine.forward(item.id, serializeResponse(item.response).replace("200 OK", "500 X"));
    expect(markedFirst).toBe(true);
  });

  it("with responses on, every request-stage forward asks for its response", async () => {
    const h = await enabled();
    h.pause({ requestId: "a" });
    h.pause({ requestId: "b" });
    h.pause({ requestId: "c" });
    await h.engine.setResponses(true);
    h.clearSent();
    await h.engine.forward("root:a");
    await h.engine.forwardMany(["root:b"]);
    await h.engine.releaseAll();
    expect(h.sent.map((s) => s.params)).toEqual([
      { requestId: "a", interceptResponse: true },
      { requestId: "b", interceptResponse: true },
      { requestId: "c", interceptResponse: true },
    ]);
  });

  it("does not carry a redirect that was not flagged", async () => {
    const h = await withResponses();
    await h.engine.setEnabled(true);
    h.pause(
      responsePause({
        responseStatusCode: 302,
        responseHeaders: [{ name: "Location", value: "/final" }],
      }),
    );
    await h.engine.forward("root:f1:response");
    h.clearSent();
    h.pause({ requestId: "f1.1", redirectedRequestId: "f1" });
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:f1.1"]);
  });
});

describe("in-flight reads, redirect hops and failed fulfils", () => {
  it("persists terminate while a body read is in flight, and recovery fails it", async () => {
    const h = await withResponses();
    let resolveBody: (v: unknown) => void = () => undefined;
    h.setRespond((s) =>
      s.method === "Fetch.getResponseBody"
        ? new Promise((r) => (resolveBody = r))
        : Promise.resolve({}),
    );
    h.pause(responsePause());
    await flush();
    const inFlight = [{ fetchRequestId: "f1", tabId: 1, stage: "response", terminate: true }];
    expect(h.saved.at(-1)).toEqual(inFlight);
    resolveBody({ body: "x", base64Encoded: false });
    await flush();
    expect(h.saved.at(-1)).toEqual([{ fetchRequestId: "f1", tabId: 1, stage: "response" }]);

    const restarted = harness({ persisted: inFlight as PausedRecord[] });
    await restarted.engine.recover(1);
    expect(restarted.sent[0]).toMatchObject({
      method: "Fetch.failRequest",
      params: { requestId: "f1" },
    });
  });

  const redirectThenHop = async (h: Awaited<ReturnType<typeof enabled>>) => {
    await h.engine.setResponses(false, "marked");
    h.setRespond(respond200);
    h.pause({ requestId: "j.0" });
    await h.engine.forward("root:j.0", undefined, { interceptResponse: true });
    h.pause(
      responsePause({
        requestId: "j.0",
        responseStatusCode: 302,
        responseHeaders: [{ name: "Location", value: "/final" }],
      }),
    );
    await h.engine.forward("root:j.0:response");
    h.clearSent();
  };

  it("queues an in-scope redirect hop when request interception is on, keeping its response flag", async () => {
    const h = await enabled();
    await redirectThenHop(h);
    h.pause({ requestId: "j.1", redirectedRequestId: "j.0", url: "https://example.com/final" });
    expect(h.sent).toEqual([]);
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:j.1"]);
    await h.engine.forward("root:j.1");
    expect(h.sent[0]?.params).toEqual({ requestId: "j.1", interceptResponse: true });
    h.pause(responsePause({ requestId: "j.1" }));
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:j.1:response"]);
  });

  it("an out-of-scope hop is continued with interceptResponse, falling back to a plain continue", async () => {
    const h = await enabled({ ...DEFAULT_SCOPE, exclude: [{ pattern: "/final", regex: false }] });
    await redirectThenHop(h);
    h.setRespond((s) =>
      s.params?.interceptResponse ? Promise.reject(new Error("no")) : Promise.resolve({}),
    );
    h.pause({ requestId: "j.1", redirectedRequestId: "j.0", url: "https://example.com/final" });
    await flush();
    expect(h.sent.map((s) => s.params)).toEqual([
      { requestId: "j.1", interceptResponse: true },
      { requestId: "j.1" },
    ]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("un-marks responseEdited when the fulfil fails and the fallback runs", async () => {
    const h = await withResponses();
    h.pause(responsePause());
    await flush();
    h.setRespond((s) =>
      s.method === "Fetch.fulfillRequest" ? Promise.reject(new Error("bad")) : Promise.resolve({}),
    );
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    await h.engine.forward(item.id, serializeResponse(item.response).replace("200 OK", "500 X"));
    expect(h.collector.markIntercept).toHaveBeenLastCalledWith("n1", { responseEdited: false });
  });
});

describe("bulk releases wait for releases in flight", () => {
  it("a forward waiting on a body read is failed before Fetch.disable is sent", async () => {
    const h = await withResponses();
    await h.engine.setEnabled(true);
    let failRead: (e: unknown) => void = () => undefined;
    h.setRespond((s) =>
      s.method === "Fetch.getResponseBody"
        ? new Promise((_, reject) => (failRead = reject))
        : Promise.resolve({}),
    );
    h.pause(responsePause());
    const forwarding = h.engine.forward("root:f1:response");
    const off = Promise.all([h.engine.setEnabled(false), h.engine.setResponses(false)]);
    await flush();
    expect(methods(h.sent)).not.toContain("Fetch.disable");
    failRead(new CdpTimeoutError("Fetch.getResponseBody", 5000));
    await Promise.all([forwarding, off]);
    const sent = methods(h.sent);
    expect(sent).toContain("Fetch.failRequest");
    expect(sent.indexOf("Fetch.failRequest")).toBeLessThan(sent.indexOf("Fetch.disable"));
    expect(h.engine.getState()).toMatchObject({ requests: false, responses: false });
  });
});

describe("request toggle phases", () => {
  /** Phases seen by every broadcast, in order, with consecutive repeats dropped. */
  function watch(h: ReturnType<typeof harness>): string[] {
    const seen: string[] = [];
    h.engine.onChange(() => {
      const { requestsPhase } = h.engine.getState();
      if (seen.at(-1) !== requestsPhase) seen.push(requestsPhase);
    });
    return seen;
  }

  /** Holds every Fetch.enable until `release` is called. */
  function gateEnable(h: ReturnType<typeof harness>): { release: () => void } {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    h.setRespond((s) =>
      s.method === "Fetch.enable" ? gate.then(() => ({})) : Promise.resolve({}),
    );
    return { release };
  }

  it("reports on only after Fetch.enable resolved", async () => {
    const h = harness();
    await h.engine.recover(1);
    const seen = watch(h);
    const gate = gateEnable(h);
    const done = h.engine.setEnabled(true);
    await flush();
    expect(h.engine.getState()).toMatchObject({ requests: false, requestsPhase: "enabling" });
    expect(seen).toEqual(["enabling"]);
    gate.release();
    await done;
    expect(seen).toEqual(["enabling", "on"]);
    expect(h.engine.getState()).toMatchObject({ requests: true, requestsPhase: "on" });
  });

  it("pauses requests that arrive while enabling", async () => {
    const h = harness();
    await h.engine.recover(1);
    const gate = gateEnable(h);
    const done = h.engine.setEnabled(true);
    await flush();
    h.pause();
    gate.release();
    await done;
    expect(h.engine.queue()).toHaveLength(1);
  });

  it("a failed enable ends off with the error and never reports on", async () => {
    const h = harness();
    await h.engine.recover(1);
    const seen = watch(h);
    h.setRespond((s) =>
      s.method === "Fetch.enable" && !s.target.sessionId
        ? Promise.reject(new Error("no debugger"))
        : Promise.resolve({}),
    );
    await h.engine.setEnabled(true);
    expect(seen).toEqual(["enabling", "off"]);
    expect(h.engine.getState()).toMatchObject({
      requests: false,
      requestsPhase: "off",
      requestsError: "no debugger",
    });
    expect(methods(h.sent).filter((m) => m === "Fetch.disable").length).toBeGreaterThan(0);
  });

  it("the next toggle clears the error", async () => {
    const h = harness();
    await h.engine.recover(1);
    h.setRespond(() => Promise.reject(new Error("boom")));
    await h.engine.setEnabled(true);
    h.setRespond(() => Promise.resolve({}));
    await h.engine.setEnabled(true);
    expect(h.engine.getState().requestsError).toBeUndefined();
    expect(h.engine.getState().requestsPhase).toBe("on");
  });

  it("a double toggle settles on the last request", async () => {
    const h = harness();
    await h.engine.recover(1);
    const seen = watch(h);
    const gate = gateEnable(h);
    const first = h.engine.setEnabled(true);
    const second = h.engine.setEnabled(false);
    await flush();
    gate.release();
    await Promise.all([first, second]);
    expect(h.engine.getState()).toMatchObject({ requests: false, requestsPhase: "off" });
    expect(seen.at(-1)).toBe("off");
  });

  it("reports off only after queued pauses were continued", async () => {
    const h = await enabled();
    h.pause();
    const seen = watch(h);
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    h.setRespond((s) =>
      s.method === "Fetch.continueRequest" ? gate.then(() => ({})) : Promise.resolve({}),
    );
    const done = h.engine.setEnabled(false);
    await flush();
    expect(seen).toEqual(["disabling"]);
    expect(h.engine.getState()).toMatchObject({ requests: true, requestsPhase: "disabling" });
    finish();
    await done;
    expect(seen).toEqual(["disabling", "off"]);
    expect(h.engine.queue()).toEqual([]);
  });

  it("enables a child that attached while enabling before reporting on", async () => {
    const h = harness();
    await h.engine.recover(1);
    const seen = watch(h);
    const gate = gateEnable(h);
    const done = h.engine.setEnabled(true);
    await flush();
    h.setSessions([
      ...[{ target: { tabId: 1 }, type: "page" }],
      { target: { tabId: 1, sessionId: "F2" }, type: "iframe" },
    ]);
    gate.release();
    await done;
    const enabledOn = h.sent
      .filter((s) => s.method === "Fetch.enable")
      .map((s) => s.target.sessionId ?? "root");
    expect(enabledOn).toContain("F2");
    expect(seen).toEqual(["enabling", "on"]);
  });
});

describe("uncovered children", () => {
  const failOn = (h: ReturnType<typeof harness>, ids: string[], err: () => unknown) =>
    h.setRespond((s) =>
      s.method === "Fetch.enable" && ids.includes(s.target.sessionId ?? "root")
        ? Promise.reject(err())
        : Promise.resolve({}),
    );

  it("a root failure fails the enable and undoes the children", async () => {
    const h = harness();
    await h.engine.recover(1);
    failOn(h, ["root"], () => new Error("no debugger"));
    await h.engine.setEnabled(true);
    expect(h.engine.getState()).toMatchObject({
      requests: false,
      requestsPhase: "off",
      requestsError: "no debugger",
      uncovered: 0,
    });
    expect(methods(h.sent)).toContain("Fetch.disable");
  });

  it("a child that times out is uncovered, not fatal", async () => {
    const h = harness();
    await h.engine.recover(1);
    failOn(h, ["SW"], () => new CdpTimeoutError("Fetch.enable", 5000));
    await h.engine.setEnabled(true);
    expect(h.engine.getState()).toMatchObject({ requestsPhase: "on", uncovered: 1 });
  });

  it("a child that detached meanwhile is not counted", async () => {
    const h = harness();
    await h.engine.recover(1);
    h.setRespond((s) => {
      if (s.target.sessionId !== "F") return Promise.resolve({});
      h.setSessions([{ target: { tabId: 1 }, type: "page" }]);
      return Promise.reject(new Error("Session with given id not found"));
    });
    await h.engine.setEnabled(true);
    expect(h.engine.getState()).toMatchObject({ requestsPhase: "on", uncovered: 0 });
  });

  it("reports the children it could not confirm when the session list keeps changing", async () => {
    const h = harness();
    await h.engine.recover(1);
    let n = 0;
    h.setRespond((s) => {
      if (s.method === "Fetch.enable" && !s.target.sessionId) {
        h.setSessions([
          { target: { tabId: 1 }, type: "page" },
          { target: { tabId: 1, sessionId: `N${n++}` }, type: "iframe" },
        ]);
      }
      return Promise.resolve({});
    });
    await h.engine.setEnabled(true);
    expect(n).toBe(3);
    expect(h.engine.getState()).toMatchObject({ requestsPhase: "on" });
    expect(h.engine.getState().uncovered).toBeGreaterThan(0);
  });

  it("retries uncovered children once after a delay", async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      await h.engine.recover(1);
      let healthy = false;
      h.setRespond((s) =>
        s.target.sessionId === "F" && !healthy
          ? Promise.reject(new Error("x"))
          : Promise.resolve({}),
      );
      await h.engine.setEnabled(true);
      expect(h.engine.getState().uncovered).toBe(1);
      healthy = true;
      await vi.advanceTimersByTimeAsync(1100);
      expect(h.engine.getState()).toMatchObject({ requestsPhase: "on", uncovered: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("forgets an uncovered child that detached", async () => {
    const h = harness();
    await h.engine.recover(1);
    failOn(h, ["F"], () => new Error("x"));
    await h.engine.setEnabled(true);
    h.emitTargetDetached("F");
    expect(h.engine.getState().uncovered).toBe(0);
  });
});
