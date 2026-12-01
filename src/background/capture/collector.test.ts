import { describe, expect, it, vi } from "vitest";
import type { Cdp, CdpTarget } from "../session/cdp";
import { createCollector } from "./collector";
import * as fx from "./fixtures";
import type { HistoryEntry } from "./types";

type Handler = (t: CdpTarget, p: never) => void;
const TAB = 7;
const root: CdpTarget = { tabId: TAB };
const child: CdpTarget = { tabId: TAB, sessionId: "w1" };

function setup(opts: { capacity?: number; maxBodyBytes?: number } = {}) {
  const handlers = new Map<string, Set<Handler>>();
  const sent: { target: CdpTarget; method: string; params: unknown }[] = [];
  let respond: (method: string) => unknown = () => ({ body: "hello", base64Encoded: false });
  const cdp = {
    send: vi.fn((target: CdpTarget, method: string, params?: unknown) => {
      sent.push({ target, method, params });
      try {
        return Promise.resolve(respond(method));
      } catch (e) {
        return Promise.reject(e);
      }
    }),
    on: (method: string, h: Handler) => {
      const set = handlers.get(method) ?? new Set();
      handlers.set(method, set.add(h));
      return () => set.delete(h);
    },
    onDetach: () => () => undefined,
  } as unknown as Cdp;
  const collector = createCollector({
    cdp,
    contextTypeOf: (s) => (s === "w1" ? "worker" : "page"),
    ...opts,
  });
  const changes: HistoryEntry[][] = [];
  collector.onChange((c) => changes.push(c));
  const emit = (name: string, params: unknown, target: CdpTarget = root) =>
    handlers.get(`Network.${name}`)?.forEach((h) => h(target, params as never));
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return {
    collector,
    emit,
    flush,
    sent,
    changes,
    handlers,
    setRespond: (f: (m: string) => unknown) => (respond = f),
  };
}

describe("collector", () => {
  it("captures a simple GET", async () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ url: "https://example.com/a?x=1" }));
    s.emit("responseReceived", fx.responseReceived("r1", { headers: { "X-A": "b" } }));
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 5 }));
    await s.flush();
    const [e] = s.collector.entries();
    expect(e).toMatchObject({
      id: 1,
      requestId: "r1",
      contextType: "page",
      resourceType: "Fetch",
      startedAt: 1700000000000,
      state: "complete",
      mimeType: "text/plain",
      encodedBytes: 5,
      request: { method: "GET", url: "https://example.com/a?x=1" },
      response: {
        status: 200,
        httpVersion: "HTTP/2",
        headers: [{ name: "X-A", value: "b" }],
        body: { base64: "aGVsbG8=" },
      },
      flags: {
        preflight: false,
        fromCache: false,
        redirected: false,
        requestBodyIncomplete: false,
      },
    });
    expect(e?.durationMs).toBeCloseTo(250);
    expect(s.sent.find((c) => c.method === "Network.getResponseBody")?.target).toEqual(root);
    expect(s.collector.get(1)).toBe(e);
  });

  it("captures an inline POST body", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({ method: "POST", postData: "a=1", hasPostData: true }),
    );
    expect(s.collector.entries()[0]?.request.body).toEqual({ base64: "YT0x" });
  });

  it("uses postDataEntries bytes", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        method: "POST",
        hasPostData: true,
        postDataEntries: [{ bytes: "AAE=" }, { bytes: "Ag==" }],
      }),
    );
    expect(s.collector.entries()[0]?.request.body).toEqual({ base64: "AAEC" });
  });

  it("fetches post data when hasPostData but nothing inline, flags failures", async () => {
    const s = setup();
    s.setRespond(() => ({ postData: "big", base64Encoded: false }));
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ method: "POST", hasPostData: true }));
    await s.flush();
    expect(s.collector.entries()[0]?.request.body).toEqual({ base64: "Ymln" });
    expect(s.sent.at(-1)).toMatchObject({ method: "Network.getRequestPostData", target: root });

    s.setRespond(() => {
      throw new Error("gone");
    });
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({ requestId: "r2", method: "POST", hasPostData: true }),
    );
    await s.flush();
    expect(s.collector.entries()[1]?.flags.requestBodyIncomplete).toBe(true);
  });

  it("applies request ExtraInfo arriving after requestWillBeSent", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit(
      "requestWillBeSentExtraInfo",
      fx.requestExtra("r1", { Cookie: "a=1", Host: "example.com" }),
    );
    expect(s.collector.entries()[0]?.request.headers).toEqual([
      { name: "Cookie", value: "a=1" },
      { name: "Host", value: "example.com" },
    ]);
  });

  it("applies request ExtraInfo arriving before requestWillBeSent", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSentExtraInfo", fx.requestExtra("r1", { Cookie: "a=1" }));
    expect(s.collector.entries()).toHaveLength(0);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    expect(s.collector.entries()[0]?.request.headers).toEqual([{ name: "Cookie", value: "a=1" }]);
  });

  it("splits multi-value Set-Cookie from response ExtraInfo, in either order", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("responseReceivedExtraInfo", fx.responseExtra("r1", { "set-cookie": "a=1\nb=2" }));
    expect(s.collector.entries()[0]?.response?.headers).toEqual([
      { name: "set-cookie", value: "a=1" },
      { name: "set-cookie", value: "b=2" },
    ]);

    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r2" }));
    s.emit("responseReceivedExtraInfo", fx.responseExtra("r2", { "set-cookie": "c=3" }));
    s.emit("responseReceived", fx.responseReceived("r2"));
    expect(s.collector.entries()[1]?.response?.headers).toEqual([
      { name: "set-cookie", value: "c=3" },
    ]);
  });

  it("splits a redirect chain into two entries with the same requestId", async () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ url: "https://example.com/old" }));
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        url: "https://example.com/new",
        timestamp: 100.1,
        redirectResponse: fx.response({
          status: 302,
          statusText: "Found",
          headers: { Location: "/new" },
        }),
      }),
    );
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("loadingFinished", fx.loadingFinished("r1"));
    await s.flush();
    const [a, b] = s.collector.entries();
    expect(a).toMatchObject({
      state: "complete",
      response: { status: 302 },
      flags: { redirected: true },
    });
    expect(a?.durationMs).toBeCloseTo(100);
    expect(b).toMatchObject({
      request: { url: "https://example.com/new" },
      response: { status: 200 },
      flags: { redirected: false },
    });
    expect(b?.id).toBeGreaterThan(a?.id ?? 0);
  });

  it("marks failed requests", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ url: "http://localhost:1/" }));
    s.emit("loadingFailed", fx.loadingFailed("r1"));
    expect(s.collector.entries()[0]).toMatchObject({
      state: "failed",
      error: "net::ERR_CONNECTION_REFUSED",
    });
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r2" }));
    s.emit("loadingFailed", fx.loadingFailed("r2", "net::ERR_ABORTED", true));
    expect(s.collector.entries()[1]?.error).toBe("net::ERR_ABORTED (canceled)");
  });

  it("does not fetch bodies that are too large", async () => {
    const s = setup({ maxBodyBytes: 10 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 11 }));
    await s.flush();
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(false);
    expect(s.collector.entries()[0]?.response?.body).toEqual({
      base64: "",
      unavailable: "too large",
    });
  });

  it("records getResponseBody failure as unavailable and emits twice", async () => {
    const s = setup();
    s.setRespond(() => {
      throw new Error("No resource with given identifier found");
    });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", fx.responseReceived("r1"));
    const before = s.changes.length;
    s.emit("loadingFinished", fx.loadingFinished("r1"));
    expect(s.changes.length).toBe(before + 1);
    await s.flush();
    expect(s.changes.length).toBe(before + 2);
    expect(s.collector.entries()[0]?.response?.body?.unavailable).toContain("No resource");
  });

  it("attributes worker requests reported on a child session", async () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent(), child);
    s.emit("responseReceived", fx.responseReceived("r1"), child);
    s.emit("loadingFinished", fx.loadingFinished("r1"), child);
    await s.flush();
    expect(s.collector.entries()[0]).toMatchObject({ sessionId: "w1", contextType: "worker" });
    expect(s.sent.find((c) => c.method === "Network.getResponseBody")?.target).toEqual(child);
  });

  it("ignores other tabs", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent(), { tabId: 99 });
    expect(s.collector.entries()).toHaveLength(0);
  });

  it("flags preflights and cache hits", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ type: "Preflight", method: "OPTIONS" }));
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r2" }));
    s.emit("responseReceived", fx.responseReceived("r2", { fromDiskCache: true }));
    const [a, b] = s.collector.entries();
    expect(a?.flags.preflight).toBe(true);
    expect(b?.flags.fromCache).toBe(true);
  });

  it("evicts the oldest entries beyond capacity", () => {
    const s = setup({ capacity: 2 });
    s.collector.start(TAB);
    for (const id of ["a", "b", "c"])
      s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: id }));
    expect(s.collector.entries().map((e) => e.requestId)).toEqual(["b", "c"]);
    expect(s.collector.get(1)).toBeUndefined();
  });

  it("returns stable snapshots, stops on stop(), and clears", () => {
    const s = setup();
    const stop = s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    const snap = s.collector.entries();
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r2" }));
    expect(snap).toHaveLength(1);
    stop();
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r3" }));
    expect(s.collector.entries()).toHaveLength(2);
    s.collector.start(TAB);
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r4" }));
    expect(s.collector.entries()).toHaveLength(3);
    s.collector.clear();
    expect(s.collector.entries()).toHaveLength(0);
  });
});
