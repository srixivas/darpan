import type { Protocol } from "devtools-protocol";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SCOPE, patternsFor } from "../shared/filter/scope";
import { createFetchDispatcher } from "./fetch-dispatcher";
import { createInterceptEngine } from "./intercept/engine";
import { createRepeaterEngine } from "./repeater/engine";
import type { Cdp, CdpTarget } from "./session/cdp";

type Sent = { target: CdpTarget; method: string; params?: Record<string, unknown> };
type Handler = (t: CdpTarget, p: unknown) => void;

function setup(
  secret: { peek(): string | null; get(): Promise<string> } = {
    peek: () => "s3cret",
    get: async () => "s3cret",
  },
) {
  const handlers = new Map<string, Set<Handler>>();
  const detaches = new Set<(t: CdpTarget, r: string) => void>();
  const sent: Sent[] = [];
  let commandImpl: (s: Sent) => Promise<unknown> = async (s) => {
    if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
    if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
    if (s.method === "Runtime.evaluate") return { result: { type: "string", value: "ok" } };
    if (s.method === "Fetch.getResponseBody") return { body: "rep-body", base64Encoded: false };
    return {};
  };

  const cdp = {
    send: (target: CdpTarget, method: string, params?: Record<string, unknown>) => {
      const s: Sent = params ? { target, method, params } : { target, method };
      sent.push(s);
      return commandImpl(s);
    },
    on: (method: string, h: Handler) => {
      const set = handlers.get(method) ?? new Set();
      handlers.set(method, set.add(h));
      return () => set.delete(h);
    },
    onDetach: (h: (t: CdpTarget, r: string) => void) => (detaches.add(h), () => detaches.delete(h)),
  } as unknown as Cdp;

  const sessions: Array<{ target: CdpTarget; type: string }> = [
    { target: { tabId: 1 }, type: "page" },
    { target: { tabId: 1, sessionId: "F1" }, type: "iframe" },
    { target: { tabId: 1, sessionId: "W1" }, type: "worker" },
  ];

  const dispatcher = createFetchDispatcher({
    cdp,
    sessions: () => sessions,
    markerSecret: secret,
  });
  const intercept = createInterceptEngine({
    cdp,
    tabId: () => 1,
    sessions: () => sessions,
    store: { load: vi.fn(async () => []), save: vi.fn(async () => undefined) },
    collector: {
      markIntercept: vi.fn(),
      pendingResponseExtra: vi.fn(() => undefined),
      initiatorFor: vi.fn(() => undefined),
      onInitiator: vi.fn(() => () => undefined),
    },
    badge: vi.fn(),
    now: () => 1000,
    fetch: dispatcher.interceptPort,
  });
  let seq = 1;
  const repeater = createRepeaterEngine({
    cdp,
    tabId: () => 1,
    tabUrl: () => "https://example.com/",
    sessions: () => sessions,
    fetch: dispatcher.repeaterPort,
    makeToken: () => `tok${seq++}`,
    now: () => 2000,
    log: vi.fn(),
  });

  const emitPause = (
    o: Partial<Protocol.Fetch.RequestPausedEvent> & { url?: string } = {},
    target: CdpTarget = { tabId: 1 },
  ) => {
    const { url, ...rest } = o;
    handlers.get("Fetch.requestPaused")?.forEach((h) =>
      h(target, {
        requestId: "f1",
        networkId: "n1",
        frameId: "fr",
        resourceType: "Fetch",
        request: {
          url: url ?? "https://example.com/normal",
          method: "GET",
          headers: { Accept: "*/*" },
          initialPriority: "High",
          referrerPolicy: "no-referrer",
        },
        ...rest,
      }),
    );
  };

  return {
    dispatcher,
    intercept,
    repeater,
    sent,
    setCommand: (fn: typeof commandImpl) => (commandImpl = fn),
    emitPause,
  };
}

describe("fetch dispatcher coordination", () => {
  it("routes marker requests and their responses to Repeater FIRST, never entering Intercept queue", async () => {
    const h = setup();
    await h.intercept.recover(1);
    await h.intercept.setEnabled(true);
    await h.intercept.setResponses(true);
    h.sent.length = 0;

    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        // Interleave a normal page request with the Repeater marker request.
        h.emitPause({ requestId: "normal-1", networkId: "nn1", url: "https://example.com/page" });
        h.emitPause({
          requestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/api?__darpan=tok1",
        });
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && s.params?.requestId === "rep-1") {
        h.emitPause({
          requestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/api",
          responseStatusCode: 200,
          responseStatusText: "OK",
          responseHeaders: [],
        });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "pong", base64Encoded: false };
      return {};
    });

    const res = await h.repeater.send("GET /api HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(res.status).toBe(200);
    // Only the normal request entered Intercept; Repeater's request/response never queued.
    expect(h.intercept.queue().map((q) => q.id)).toEqual(["root:normal-1"]);
    // Intercept remained enabled without calling Fetch.disable when Repeater finished.
    expect(h.sent.some((s) => s.method === "Fetch.disable")).toBe(false);
    const lastEnable = [...h.sent].reverse().find((s) => s.method === "Fetch.enable");
    expect(lastEnable?.params).toEqual({
      patterns: [
        ...patternsFor(DEFAULT_SCOPE, "Request"),
        ...patternsFor(DEFAULT_SCOPE, "Response"),
      ],
    });
  });

  it("keeps Repeater patterns enabled when Intercept turns OFF mid-send, then disables after send completes", async () => {
    const h = setup();
    await h.intercept.recover(1);
    await h.intercept.setEnabled(true);
    h.sent.length = 0;

    let resumeRepeater!: () => void;
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        h.emitPause({
          requestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/api?__darpan=tok1",
        });
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && s.params?.requestId === "rep-1") {
        await new Promise<void>((r) => (resumeRepeater = r));
        h.emitPause({
          requestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/api",
          responseStatusCode: 200,
          responseStatusText: "OK",
          responseHeaders: [],
        });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "ok", base64Encoded: false };
      return {};
    });

    const sending = h.repeater.send("GET /api HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    await new Promise((r) => setTimeout(r, 0));

    // Turn Intercept OFF while Repeater is still in flight.
    await h.intercept.setEnabled(false);
    expect(h.sent.some((s) => s.method === "Fetch.disable")).toBe(false);
    const activePatterns = [...h.sent].reverse().find((s) => s.method === "Fetch.enable")?.params;
    expect(activePatterns).toEqual({
      patterns: [
        { urlPattern: "*__darpan=*", requestStage: "Request" },
        { urlPattern: "*__darpan=*", requestStage: "Response" },
      ],
    });

    // Finish Repeater send; Fetch.disable now runs because Intercept is OFF.
    resumeRepeater();
    const res = await sending;
    expect(res.status).toBe(200);
    expect(h.sent.some((s) => s.method === "Fetch.disable")).toBe(true);
  });

  it("keeps redirect follow-up hops out of Intercept queue and provides merged childExtras", async () => {
    const h = setup();
    await h.intercept.recover(1);
    await h.intercept.setEnabled(true);

    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        h.emitPause({
          requestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/redir?__darpan=tok1",
        });
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && s.params?.requestId === "rep-1") {
        expect(h.dispatcher.childExtras({ sessionId: "F2", type: "iframe" })).toHaveLength(1);
        expect(h.dispatcher.childExtras({ sessionId: "W2", type: "worker" })).toEqual([]);
        h.emitPause({
          requestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/redir",
          responseStatusCode: 302,
          responseStatusText: "Found",
          responseHeaders: [{ name: "Location", value: "/final" }],
        });
        return {};
      }
      if (s.method === "Fetch.continueResponse" && s.params?.requestId === "rep-1") {
        h.emitPause({
          requestId: "rep-2",
          redirectedRequestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/final",
        });
        return {};
      }
      if (s.method === "Fetch.continueRequest" && s.params?.requestId === "rep-2") {
        h.emitPause({
          requestId: "rep-2",
          networkId: "nr1",
          url: "https://example.com/final",
          responseStatusCode: 200,
          responseStatusText: "OK",
          responseHeaders: [],
        });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "done", base64Encoded: false };
      return {};
    });

    const res = await h.repeater.send("GET /redir HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: true,
    });
    expect(res.status).toBe(200);
    expect(h.intercept.queue()).toEqual([]);
  });

  it("startup releasePersisted recovery does not clobber an active Repeater Fetch.enable", async () => {
    const h = setup();
    let releaseRepeater!: () => void;
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        h.emitPause({
          requestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/api?__darpan=tok1",
        });
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && s.params?.requestId === "rep-1") {
        await new Promise<void>((r) => (releaseRepeater = r));
        h.emitPause({
          requestId: "rep-1",
          networkId: "nr1",
          url: "https://example.com/api",
          responseStatusCode: 200,
          responseStatusText: "OK",
          responseHeaders: [],
        });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "ok", base64Encoded: false };
      return {};
    });

    const sending = h.repeater.send("GET /api HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    await new Promise((r) => setTimeout(r, 0));

    // Startup recovery runs while Repeater is in flight; Fetch.disable must NOT run.
    await h.intercept.recover(1);
    expect(h.sent.some((s) => s.method === "Fetch.disable")).toBe(false);

    releaseRepeater();
    const res = await sending;
    expect(res.status).toBe(200);
    expect(h.sent.some((s) => s.method === "Fetch.disable")).toBe(true);
  });

  it("fails an unclaimed marker pause (stale after a worker restart) instead of queueing or leaking it", async () => {
    const h = setup();
    await h.intercept.recover(1);
    await h.intercept.setEnabled(true);
    h.sent.length = 0;

    h.emitPause({ requestId: "orphan", url: "https://example.com/api?x=1&__darpan=s3cret.stale" });

    expect(h.sent).toEqual([
      {
        target: { tabId: 1 },
        method: "Fetch.failRequest",
        params: { requestId: "orphan", errorReason: "BlockedByClient" },
      },
    ]);
    expect(h.intercept.queue()).toHaveLength(0);
  });

  it("leaves a page URL with its own __darpan= param alone (queued, not failed)", async () => {
    const h = setup();
    await h.intercept.recover(1);
    await h.intercept.setEnabled(true);
    h.sent.length = 0;

    h.emitPause({ requestId: "page-1", url: "https://example.com/x?__darpan=1" });
    h.emitPause({ requestId: "page-2", url: "https://example.com/x?__darpan=stale" });

    expect(h.sent.filter((s) => s.method === "Fetch.failRequest")).toEqual([]);
    expect(h.intercept.queue()).toHaveLength(2);
  });

  it("waits for an unloaded secret before classifying a pause, then fails the orphan", async () => {
    let loaded: string | null = null;
    let release: (s: string) => void = () => undefined;
    const h = setup({
      peek: () => loaded,
      get: () =>
        new Promise<string>((r) => {
          release = (s) => {
            loaded = s;
            r(s);
          };
        }),
    });
    await h.intercept.recover(1);
    await h.intercept.setEnabled(true);
    h.sent.length = 0;

    h.emitPause({ requestId: "orphan", url: "https://example.com/api?__darpan=s3cret.stale" });
    expect(h.sent).toEqual([]);
    expect(h.intercept.queue()).toHaveLength(0);
    release("s3cret");
    await vi.waitFor(() => expect(h.sent.map((s) => s.method)).toEqual(["Fetch.failRequest"]));
    expect(h.intercept.queue()).toHaveLength(0);
  });

  it("falls back to the normal path when the secret never loads", async () => {
    vi.useFakeTimers();
    try {
      const h = setup({ peek: () => null, get: () => new Promise<string>(() => undefined) });
      await h.intercept.recover(1);
      await h.intercept.setEnabled(true);
      h.emitPause({ requestId: "p", url: "https://example.com/api?__darpan=whatever" });
      await vi.advanceTimersByTimeAsync(2500);
      expect(h.intercept.queue()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("restore backstop: first recovery sends Fetch.disable even with no persisted records", async () => {
    const h = setup();
    await h.intercept.recover(1);
    const disables = h.sent.filter((s) => s.method === "Fetch.disable");
    expect(disables.some((s) => s.target.sessionId === undefined)).toBe(true);
  });
});

describe("strict Intercept enable through the dispatcher", () => {
  it("keeps the enable on and counts a child that rejects Fetch.enable as uncovered", async () => {
    const h = setup();
    h.setCommand(async (s) => {
      if (s.method === "Fetch.enable" && s.target.sessionId === "F1") throw new Error("gone");
      return {};
    });
    await h.intercept.setEnabled(true);
    expect(h.intercept.getState()).toMatchObject({
      requests: true,
      requestsPhase: "on",
      uncovered: 1,
    });
  });

  it("fails the enable when the root rejects it", async () => {
    const h = setup();
    h.setCommand(async (s) => {
      if (s.method === "Fetch.enable" && !s.target.sessionId) throw new Error("gone");
      return {};
    });
    await h.intercept.setEnabled(true);
    expect(h.intercept.getState()).toMatchObject({
      requests: false,
      requestsPhase: "off",
      requestsError: "gone",
    });
  });

  it("enables normally when every session accepts", async () => {
    const h = setup();
    await h.intercept.setEnabled(true);
    expect(h.intercept.getState()).toMatchObject({ requests: true, requestsPhase: "on" });
  });
});
