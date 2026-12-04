import type { Protocol } from "devtools-protocol";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import type { RequestInitiator } from "../../shared/initiator";
import type { CdpTarget } from "../session/cdp";
import { createPauseHandler } from "./pause-handler";
import { createPausedQueue } from "./queue";

const TAB = 1;

function setup() {
  const queue = createPausedQueue({
    store: { load: async () => [], save: async () => undefined },
    badge: () => undefined,
    ready: Promise.resolve(),
  });
  const initiators = new Map<string, RequestInitiator>();
  const listeners = new Set<
    (target: { requestId: string; sessionId?: string }, initiator: RequestInitiator) => void
  >();
  const key = (requestId: string, sessionId?: string) => `${sessionId ?? "root"}:${requestId}`;

  const collector = {
    markIntercept: vi.fn(),
    pendingResponseExtra: vi.fn(() => undefined),
    initiatorFor(requestId: string, sessionId?: string): RequestInitiator | undefined {
      const exact = initiators.get(key(requestId, sessionId));
      if (exact) return exact;
      for (const [k, val] of initiators) {
        if (k.endsWith(`:${requestId}`)) return val;
      }
      return undefined;
    },
    onInitiator(
      cb: (target: { requestId: string; sessionId?: string }, initiator: RequestInitiator) => void,
    ) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };

  const emitInitiator = (
    requestId: string,
    initiator: RequestInitiator,
    sessionId?: string,
  ): void => {
    initiators.set(key(requestId, sessionId), initiator);
    const ev: { requestId: string; sessionId?: string } = { requestId };
    if (sessionId !== undefined) ev.sessionId = sessionId;
    for (const cb of listeners) cb(ev, initiator);
  };

  const handler = createPauseHandler({
    cdp: { send: vi.fn(async () => undefined) },
    queue,
    collector,
    log: vi.fn(),
    now: () => 1000,
    tabId: () => TAB,
    state: () => ({ requests: true, responses: false, scope: DEFAULT_SCOPE }),
  });

  const pauseEvent = (
    o: Partial<Protocol.Fetch.RequestPausedEvent> = {},
  ): Protocol.Fetch.RequestPausedEvent => ({
    requestId: "f1",
    networkId: "n1",
    frameId: "fr1",
    resourceType: "Fetch",
    request: {
      url: "https://example.com/api",
      method: "GET",
      headers: {},
      initialPriority: "High",
      referrerPolicy: "no-referrer",
    },
    ...o,
  });

  return { queue, handler, emitInitiator, pauseEvent, collector };
}

describe("pause-handler initiator correlation", () => {
  it("attaches initiator when Network.requestWillBeSent precedes Fetch.requestPaused", () => {
    const s = setup();
    const initiator: RequestInitiator = {
      type: "script",
      hasUserGesture: true,
      frames: [
        {
          functionName: "callApi",
          url: "https://example.com/app.js",
          lineNumber: 5,
          columnNumber: 2,
        },
      ],
    };
    s.emitInitiator("n1", initiator);

    s.handler.onPaused({ tabId: TAB }, s.pauseEvent());
    expect(s.queue.items()[0]?.initiator).toEqual(initiator);
  });

  it("updates queued PausedItem when Network.requestWillBeSent arrives after Fetch.requestPaused", () => {
    const s = setup();
    s.handler.onPaused({ tabId: TAB }, s.pauseEvent());
    expect(s.queue.items()[0]?.initiator).toBeUndefined();

    const initiator: RequestInitiator = {
      type: "parser",
      url: "https://example.com/index.html",
      lineNumber: 12,
      hasUserGesture: false,
    };
    s.emitInitiator("n1", initiator);
    expect(s.queue.items()[0]?.initiator).toEqual(initiator);
  });

  it("correlates redirect hops carrying inheritedFromRedirect", () => {
    const s = setup();
    const inherited: RequestInitiator = {
      type: "script",
      url: "https://example.com/app.js",
      hasUserGesture: true,
      inheritedFromRedirect: true,
    };
    s.emitInitiator("n1", inherited);

    s.handler.onPaused(
      { tabId: TAB },
      s.pauseEvent({ requestId: "f2", networkId: "n1", redirectedRequestId: "f1" }),
    );
    expect(s.queue.items()[0]?.initiator).toEqual(inherited);
  });

  it("correlates worker requests whether Fetch pauses on worker or root session", () => {
    const s = setup();
    const workerInitiator: RequestInitiator = {
      type: "script",
      url: "https://example.com/worker.js",
      hasUserGesture: false,
    };
    const rootTarget: CdpTarget = { tabId: TAB };
    const workerTarget: CdpTarget = { tabId: TAB, sessionId: "w1" };

    // Out-of-order: Fetch pauses on root, Network arrives on worker session w1.
    s.handler.onPaused(rootTarget, s.pauseEvent({ requestId: "f-root", networkId: "nw1" }));
    s.emitInitiator("nw1", workerInitiator, "w1");
    expect(s.queue.get("root:f-root")?.initiator).toEqual(workerInitiator);

    // Direct: Network arrived on w1, Fetch pauses on w1.
    s.handler.onPaused(workerTarget, s.pauseEvent({ requestId: "f-worker", networkId: "nw1" }));
    expect(s.queue.get("w1:f-worker")?.initiator).toEqual(workerInitiator);
  });

  it("leaves initiator undefined when networkId is missing or initiator is absent", () => {
    const s = setup();
    const noNetworkId = s.pauseEvent({ requestId: "f-no-net" });
    delete noNetworkId.networkId;
    s.handler.onPaused({ tabId: TAB }, noNetworkId);
    s.handler.onPaused(
      { tabId: TAB },
      s.pauseEvent({ requestId: "f-absent", networkId: "n-absent" }),
    );

    expect(s.queue.get("root:f-no-net")?.initiator).toBeUndefined();
    expect(s.queue.get("root:f-absent")?.initiator).toBeUndefined();
    expect(s.collector.markIntercept).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite existing root initiator or cross-update non-root sessions on fallback", () => {
    const s = setup();
    const rootInit: RequestInitiator = {
      type: "parser",
      url: "https://example.com/root.html",
      hasUserGesture: false,
    };
    const workerInit: RequestInitiator = {
      type: "script",
      url: "https://example.com/worker.js",
      hasUserGesture: false,
    };
    const rootTarget: CdpTarget = { tabId: TAB };
    const childTarget: CdpTarget = { tabId: TAB, sessionId: "c1" };

    s.emitInitiator("nc", rootInit);
    s.handler.onPaused(rootTarget, s.pauseEvent({ requestId: "f-root-has", networkId: "nc" }));
    s.handler.onPaused(childTarget, s.pauseEvent({ requestId: "f-child", networkId: "nc" }));

    // Worker event with same networkId must not overwrite root's existing initiator or update c1.
    s.emitInitiator("nc", workerInit, "w1");
    expect(s.queue.get("root:f-root-has")?.initiator).toEqual(rootInit);
    expect(s.queue.get("c1:f-child")?.initiator).toEqual(rootInit);

    // Root event must not cross-update a child session item when exact match is empty.
    s.handler.onPaused(childTarget, s.pauseEvent({ requestId: "f-child-2", networkId: "n-root" }));
    s.emitInitiator("n-root", rootInit);
    expect(s.queue.get("c1:f-child-2")?.initiator).toBeUndefined();
  });
});

describe("pause-handler plugin async races", () => {
  function setupAsync(opts?: { cap?: number; responses?: boolean; live?: () => boolean }) {
    const queue = createPausedQueue({
      store: { load: async () => [], save: async () => undefined },
      badge: () => undefined,
      ready: Promise.resolve(),
      ...(opts?.cap !== undefined && { cap: opts.cap }),
    });
    let resolvePlugin!: () => void;
    const pluginDone = new Promise<void>((r) => {
      resolvePlugin = r;
    });
    const send = vi.fn(async () => undefined);
    let responses = opts?.responses ?? false;
    const handler = createPauseHandler({
      cdp: { send },
      queue,
      collector: {
        markIntercept: vi.fn(),
        pendingResponseExtra: vi.fn(() => undefined),
        initiatorFor: vi.fn(() => undefined),
        onInitiator: () => () => undefined,
      },
      log: vi.fn(),
      now: () => 1000,
      tabId: () => TAB,
      state: () => ({ requests: true, responses, scope: DEFAULT_SCOPE }),
      ...(opts?.live && { isLiveTarget: opts.live }),
      plugins: {
        hasPlugins: true,
        transformPause: async () => {
          await pluginDone;
          return { headers: [{ name: "X-Plugin", value: "1" }] };
        },
      },
    });
    const pauseEvent = (id: string): Protocol.Fetch.RequestPausedEvent => ({
      requestId: id,
      networkId: `n-${id}`,
      frameId: "fr1",
      resourceType: "Fetch",
      request: {
        url: `https://example.com/${id}`,
        method: "GET",
        headers: {},
        initialPriority: "High",
        referrerPolicy: "no-referrer",
      },
    });
    return {
      queue,
      handler,
      send,
      pauseEvent,
      resolvePlugin,
      setResponses: (v: boolean) => (responses = v),
    };
  }

  it("overflows and continues if queue fills while plugin is running", async () => {
    const s = setupAsync({ cap: 1 });
    s.handler.onPaused({ tabId: TAB }, s.pauseEvent("f1"));
    s.handler.onPaused({ tabId: TAB }, s.pauseEvent("f2"));
    s.resolvePlugin();
    await new Promise((r) => setTimeout(r, 0));

    expect(s.queue.items()).toHaveLength(1);
    expect(s.queue.overflow()).toBe(1);
    expect(s.send).toHaveBeenCalledWith({ tabId: TAB }, "Fetch.continueRequest", {
      requestId: "f2",
    });
  });

  it("continues without queueing if target session detaches while plugin is running", async () => {
    let live = true;
    const s = setupAsync({ live: () => live });
    const child: CdpTarget = { tabId: TAB, sessionId: "child-1" };
    s.handler.onPaused(child, s.pauseEvent("f1"));
    live = false;
    s.handler.forget("child-1");
    s.resolvePlugin();
    await new Promise((r) => setTimeout(r, 0));

    expect(s.queue.items()).toHaveLength(0);
    expect(s.send).toHaveBeenCalledWith(child, "Fetch.continueRequest", { requestId: "f1" });
  });

  it("continues a flagged response if forget() is called while plugin is running", async () => {
    const s = setupAsync({ responses: false });
    s.handler.flags.add("root:f1");
    s.handler.onPaused(
      { tabId: TAB },
      {
        ...s.pauseEvent("f1"),
        responseStatusCode: 302,
        responseHeaders: [{ name: "Location", value: "https://example.com/next" }],
      },
    );
    s.handler.forget();
    s.resolvePlugin();
    await new Promise((r) => setTimeout(r, 0));

    expect(s.queue.items()).toHaveLength(0);
    expect(s.send).toHaveBeenCalledWith({ tabId: TAB }, "Fetch.continueResponse", {
      requestId: "f1",
    });
  });
});

describe("response-stage plugin failures", () => {
  function setupResponse(transformPause: () => Promise<null>) {
    const queue = createPausedQueue({
      store: { load: async () => [], save: async () => undefined },
      badge: () => undefined,
      ready: Promise.resolve(),
    });
    const log = vi.fn();
    const handler = createPauseHandler({
      cdp: {
        send: vi.fn(async (_t: CdpTarget, method: string) =>
          method === "Fetch.getResponseBody" ? { body: "x", base64Encoded: false } : {},
        ),
      } as never,
      queue,
      collector: {
        markIntercept: vi.fn(),
        pendingResponseExtra: vi.fn(() => undefined),
        initiatorFor: vi.fn(() => undefined),
        onInitiator: () => () => undefined,
      },
      log,
      now: () => 1000,
      tabId: () => TAB,
      state: () => ({ requests: true, responses: true, scope: DEFAULT_SCOPE }),
      plugins: { hasPlugins: true, transformPause },
    });
    const event: Protocol.Fetch.RequestPausedEvent = {
      requestId: "f1",
      networkId: "n1",
      frameId: "fr1",
      resourceType: "Fetch",
      request: {
        url: "https://example.com/api",
        method: "GET",
        headers: {},
        initialPriority: "High",
        referrerPolicy: "no-referrer",
      },
      responseStatusCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/plain" }],
    };
    return { queue, handler, log, event };
  }

  it("a rejecting plugin does not reject the read and leaves the item unedited", async () => {
    const s = setupResponse(() => Promise.reject(new Error("hook")));
    s.handler.onPaused({ tabId: TAB }, s.event);
    await expect(s.handler.settled("root:f1:response")).resolves.toBeUndefined();
    const item = s.queue.get("root:f1:response");
    expect(item?.readPending).toBeUndefined();
    expect(item?.pluginTransform).toBeUndefined();
    expect(s.log).toHaveBeenCalled();
  });
});
