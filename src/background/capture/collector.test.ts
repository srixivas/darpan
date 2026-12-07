import { describe, expect, it, vi } from "vitest";
import { serializeRequest } from "../../shared/http";
import { HARD_MAX_BODY_BYTES } from "../../shared/lazy-body";
import type { Cdp, CdpTarget } from "../session/cdp";
import { createCollector } from "./collector";
import * as fx from "./fixtures";
import type { HistoryEntry } from "./types";

type Handler = (t: CdpTarget, p: never) => void;
const TAB = 7;
const root: CdpTarget = { tabId: TAB };
const child: CdpTarget = { tabId: TAB, sessionId: "w1" };

function setup(
  opts: { capacity?: number; maxBodyBytes?: number; cleanUrl?: (url: string) => string } = {},
) {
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
  it("records the URL without Repeater's marker", async () => {
    const s = setup({ cleanUrl: (u) => u.replace("&__darpan=sec.tok", "") });
    s.collector.start(TAB);
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({ url: "https://example.com/a?x=1&__darpan=sec.tok" }),
    );
    expect(s.collector.entries()[0]?.request.url).toBe("https://example.com/a?x=1");
  });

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

  it("stamps tab id, attach epoch, title and context on each entry", () => {
    const s = setup();
    s.collector.start(TAB);
    s.collector.setTabTitle("  Docs\nHome ");
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "a" }));
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "b" }), child);
    const [a, b] = s.collector.entries();
    expect(a).toMatchObject({
      tabId: TAB,
      tabEpoch: 1,
      tabTitle: "Docs Home",
      contextType: "page",
    });
    expect(b).toMatchObject({ tabId: TAB, tabEpoch: 1, contextType: "worker" });
  });

  it("starts a new epoch on every start, even for a reused tab id", () => {
    const s = setup();
    s.collector.start(TAB);
    s.collector.setTabTitle("First");
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "a" }));
    s.collector.start(9);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "b" }), { tabId: 9 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "c" }));
    const [a, b, c] = s.collector.entries();
    expect([a?.tabId, a?.tabEpoch]).toEqual([TAB, 1]);
    expect([b?.tabId, b?.tabEpoch]).toEqual([9, 2]);
    expect([c?.tabId, c?.tabEpoch]).toEqual([TAB, 3]);
    // The title belongs to the attach it was set for.
    expect(a?.tabTitle).toBe("First");
    expect(b?.tabTitle).toBeUndefined();
    expect(c?.tabTitle).toBeUndefined();
  });

  it("fills the title into requests recorded before it was known", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "a" }));
    expect(s.collector.entries()[0]).not.toHaveProperty("tabTitle");
    const before = s.changes.length;
    s.collector.setTabTitle("Docs");
    expect(s.collector.entries()[0]?.tabTitle).toBe("Docs");
    expect(s.changes.length).toBe(before + 1);
  });

  it("records the incognito state, filling entries captured before it was known", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "a" }));
    expect(s.collector.entries()[0]).not.toHaveProperty("incognito");
    s.collector.setIncognito(true);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "b" }));
    expect(s.collector.entries().map((e) => e.incognito)).toEqual([true, true]);
    // A new attach starts unknown again.
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "c" }));
    expect(s.collector.entries()[2]).not.toHaveProperty("incognito");
  });

  it("stamps the title current at request time as it changes mid-session", () => {
    const s = setup();
    s.collector.start(TAB);
    s.collector.setTabTitle("Page One");
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "a" }));
    s.collector.setTabTitle("Page Two");
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "b" }));
    s.collector.setTabTitle("   ");
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "c" }));
    expect(s.collector.entries().map((e) => e.tabTitle)).toEqual([
      "Page One",
      "Page Two",
      "Page Two",
    ]);
  });

  it("leaves the title off when it is empty", () => {
    const s = setup();
    s.collector.start(TAB);
    s.collector.setTabTitle("   ");
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    expect(s.collector.entries()[0]).not.toHaveProperty("tabTitle");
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
      unavailable: "too large (11 bytes)",
    });
  });

  it("skips the body when the decoded bytes received exceed the cap (compressed body)", async () => {
    const s = setup({ maxBodyBytes: 10 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", fx.responseReceived("r1"));
    // A small compressed transfer that decodes to more than the cap.
    s.emit("dataReceived", fx.dataReceived("r1", 6, 2));
    s.emit("dataReceived", fx.dataReceived("r1", 6, 2));
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 4 }));
    await s.flush();
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(false);
    expect(s.collector.entries()[0]?.response?.body).toEqual({
      base64: "",
      unavailable: "too large (12 bytes)",
    });
  });

  it("fetches the body when the decoded bytes are within the cap", async () => {
    const s = setup({ maxBodyBytes: 10 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("dataReceived", fx.dataReceived("r1", 10, 30));
    // encodedDataLength includes headers, so it can exceed the cap on its own.
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 30 }));
    await s.flush();
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(true);
  });

  it("skips a compressed body when no decoded byte count was observed", async () => {
    const s = setup({ maxBodyBytes: 10 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit(
      "responseReceived",
      fx.responseReceived("r1", { headers: { "Content-Encoding": "gzip" } }),
    );
    // Cached and service-worker responses may finish without dataReceived. The encoded size is
    // not a safe proxy because getResponseBody would materialize the decoded body.
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 1 }));
    await s.flush();
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(false);
    expect(s.collector.entries()[0]?.response?.body).toEqual({
      base64: "",
      unavailable: "compressed body size unknown",
    });
  });

  it("fetches a chunked compressed body by its decoded size, not its encoded size", async () => {
    const s = setup({ maxBodyBytes: 100 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ method: "POST" }));
    s.emit(
      "responseReceived",
      fx.responseReceived("r1", { headers: { "Content-Encoding": "br" } }),
    );
    s.emit("dataReceived", fx.dataReceived("r1", 40, 12));
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 12 }));
    await s.flush();
    expect(s.sent.filter((c) => c.method === "Network.getResponseBody")).toHaveLength(1);
    expect(s.collector.entries()[0]?.response?.body).toEqual({ base64: "aGVsbG8=" });
  });

  it("loads a body of unknown size only on request, once", async () => {
    const s = setup({ maxBodyBytes: 10 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit(
      "responseReceived",
      fx.responseReceived("r1", { headers: { "Content-Encoding": "gzip" } }),
    );
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 1 }));
    await s.flush();
    await s.collector.loadBody(1);
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(false);
    await s.collector.loadBody(1, { force: true });
    expect(s.sent.filter((c) => c.method === "Network.getResponseBody")).toHaveLength(1);
    expect(s.collector.get(1)?.response?.body).toEqual({ base64: "aGVsbG8=" });
  });

  it("loads an over-cap body anyway, up to the hard max, and never past it", async () => {
    const s = setup({ maxBodyBytes: 10 });
    s.collector.start(TAB);
    const finish = (id: string, decoded: number) => {
      s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: id }));
      s.emit("responseReceived", fx.responseReceived(id));
      s.emit("dataReceived", fx.dataReceived(id, decoded, 4));
      s.emit("loadingFinished", fx.loadingFinished(id, { encodedDataLength: 4 }));
    };
    finish("r1", 12);
    finish("r2", HARD_MAX_BODY_BYTES + 1);
    await s.flush();
    expect(s.collector.get(1)?.response?.body?.unavailable).toBe("too large (12 bytes)");
    await s.collector.loadBody(1);
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(false);
    await s.collector.loadBody(1, { force: true });
    expect(s.collector.get(1)?.response?.body).toEqual({ base64: "aGVsbG8=" });
    await s.collector.loadBody(2, { force: true });
    expect(s.sent.filter((c) => c.method === "Network.getResponseBody")).toHaveLength(1);
    expect(s.collector.get(2)?.response?.body?.unavailable).toMatch(/^too large \(/);
  });

  it("detects compression in a later combined response header", async () => {
    const s = setup({ maxBodyBytes: 10 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit(
      "responseReceived",
      fx.responseReceived("r1", { headers: { "Content-Encoding": "identity" } }),
    );
    s.emit(
      "responseReceivedExtraInfo",
      fx.responseExtra("r1", { "Content-Encoding": "identity, gzip" }),
    );
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 1 }));
    await s.flush();
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(false);
  });

  it("counts decoded bytes per hop: a redirect's bytes don't count for the next", async () => {
    const s = setup({ maxBodyBytes: 10 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("dataReceived", fx.dataReceived("r1", 8, 8));
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({ redirectResponse: fx.response({ status: 302 }) }),
    );
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("dataReceived", fx.dataReceived("r1", 8, 8));
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 8 }));
    await s.flush();
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(true);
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

  const redirect302 = () =>
    fx.requestWillBeSent({
      url: "https://example.com/new",
      timestamp: 100.1,
      redirectResponse: fx.response({
        status: 302,
        statusText: "Found",
        headers: { Location: "/new" },
      }),
    });
  const first = () => fx.requestWillBeSent({ url: "https://example.com/login", method: "POST" });
  const sc302 = () => fx.responseExtra("r1", { "set-cookie": "s=1", location: "/new" }, 302);
  const sc200 = () => fx.responseExtra("r1", { "set-cookie": "t=2" }, 200);

  it("handles redirect response ExtraInfo arriving after the redirect requestWillBeSent", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", first());
    s.emit("requestWillBeSent", redirect302());
    s.emit("responseReceivedExtraInfo", sc302());
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("responseReceivedExtraInfo", sc200());
    const [a, b] = s.collector.entries();
    expect(a?.response?.headers).toContainEqual({ name: "set-cookie", value: "s=1" });
    expect(b?.response?.headers).toEqual([{ name: "set-cookie", value: "t=2" }]);
  });

  it("handles redirect response ExtraInfo arriving before the redirect requestWillBeSent", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", first());
    s.emit("responseReceivedExtraInfo", sc302());
    s.emit("requestWillBeSent", redirect302());
    s.emit("responseReceivedExtraInfo", sc200());
    s.emit("responseReceived", fx.responseReceived("r1"));
    const [a, b] = s.collector.entries();
    expect(a?.response?.headers).toContainEqual({ name: "set-cookie", value: "s=1" });
    expect(b?.response?.headers).toEqual([{ name: "set-cookie", value: "t=2" }]);
  });

  it("matches request ExtraInfo to the right redirect hop in both orders", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", first());
    s.emit("requestWillBeSent", redirect302());
    s.emit("requestWillBeSentExtraInfo", fx.requestExtra("r1", { Cookie: "hop=1" }));
    s.emit("requestWillBeSentExtraInfo", fx.requestExtra("r1", { Cookie: "hop=2" }));
    let [a, b] = s.collector.entries();
    expect(a?.request.headers).toEqual([{ name: "Cookie", value: "hop=1" }]);
    expect(b?.request.headers).toEqual([{ name: "Cookie", value: "hop=2" }]);

    s.emit("requestWillBeSentExtraInfo", fx.requestExtra("r2", { Cookie: "hop=1" }));
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r2" }));
    s.emit("requestWillBeSentExtraInfo", fx.requestExtra("r2", { Cookie: "hop=2" }));
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "r2",
        timestamp: 101,
        redirectResponse: fx.response({ status: 302 }),
      }),
    );
    [a, b] = s.collector.entries().slice(2);
    expect(a?.request.headers).toEqual([{ name: "Cookie", value: "hop=1" }]);
    expect(b?.request.headers).toEqual([{ name: "Cookie", value: "hop=2" }]);
  });

  it("applies final ExtraInfo that arrives after loadingFinished", async () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("loadingFinished", fx.loadingFinished("r1"));
    s.emit("responseReceivedExtraInfo", sc200());
    await s.flush();
    expect(s.collector.entries()[0]?.response?.headers).toEqual([
      { name: "set-cookie", value: "t=2" },
    ]);
  });

  it("skips ExtraInfo bookkeeping when hasExtraInfo is false", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", { ...fx.responseReceived("r1"), hasExtraInfo: false });
    s.emit("loadingFinished", fx.loadingFinished("r1"));
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r1" }));
    s.emit("responseReceivedExtraInfo", sc200());
    expect(s.collector.entries()[0]?.response?.headers).toEqual([
      { name: "Content-Type", value: "text/plain" },
    ]);
  });

  it("ignores body fetches that resolve after stop()", async () => {
    const s = setup();
    let release: (v: unknown) => void = () => undefined;
    s.setRespond(() => new Promise((r) => (release = r)));
    const stop = s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("loadingFinished", fx.loadingFinished("r1"));
    stop();
    const n = s.changes.length;
    release({ body: "late", base64Encoded: false });
    await s.flush();
    expect(s.changes.length).toBe(n);
    expect(s.collector.entries()[0]?.response?.body).toEqual({
      base64: "",
      unavailable: "detached",
    });
  });

  it("does not inherit slots across restart", () => {
    const s = setup();
    const stop = s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    stop();
    s.collector.start(TAB);
    s.emit("responseReceived", fx.responseReceived("r1"));
    expect(s.collector.entries()[0]?.response).toBeUndefined();
  });

  it("caps live slots", () => {
    const s = setup({ capacity: 2 });
    s.collector.start(TAB);
    for (let i = 0; i < 5; i++) s.emit("requestWillBeSentExtraInfo", fx.requestExtra(`x${i}`, {}));
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "x0" }));
    // x0's stray ExtraInfo was dropped with its slot, so the entry keeps the event's headers.
    expect(s.collector.entries()[0]?.request.headers).toEqual([{ name: "Accept", value: "*/*" }]);
  });

  it("drops the slot when its entry is evicted", () => {
    const s = setup({ capacity: 1 });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "a" }));
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "b" }));
    s.emit("responseReceived", fx.responseReceived("a"));
    expect(s.collector.entries().map((e) => e.requestId)).toEqual(["b"]);
    expect(s.changes.at(-1)?.[0]?.requestId).toBe("b");
  });

  it("records empty bodies for 204 and HEAD without fetching", async () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceived", fx.responseReceived("r1", { status: 204 }));
    s.emit("loadingFinished", fx.loadingFinished("r1", { encodedDataLength: 0 }));
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r2", method: "HEAD" }));
    s.emit("responseReceived", fx.responseReceived("r2"));
    s.emit("loadingFinished", fx.loadingFinished("r2"));
    await s.flush();
    expect(s.sent.some((c) => c.method === "Network.getResponseBody")).toBe(false);
    for (const e of s.collector.entries()) expect(e.response?.body).toEqual({ base64: "" });
  });

  it("flags non-ASCII getRequestPostData fallback as incomplete", async () => {
    const s = setup();
    s.setRespond(() => ({ postData: "h\u00e9", base64Encoded: false }));
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ method: "POST", hasPostData: true }));
    await s.flush();
    expect(s.collector.entries()[0]?.flags.requestBodyIncomplete).toBe(true);
  });

  it("serializes an h2 request without Host using the URL host", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ url: "https://example.com/p" }));
    s.emit(
      "requestWillBeSentExtraInfo",
      fx.requestExtra("r1", { ":authority": "example.com", ":method": "GET", accept: "*/*" }),
    );
    const req = s.collector.entries()[0]?.request;
    expect(req && serializeRequest(req)).toBe(
      "GET /p HTTP/1.1\r\nHost: example.com\r\naccept: */*\r\n\r\n",
    );
  });

  it("queues response ExtraInfo whose status matches no waiting entry instead of misattributing it", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", first());
    s.emit("requestWillBeSent", redirect302());
    s.emit("responseReceivedExtraInfo", sc200());
    let [a] = s.collector.entries();
    expect(a?.response?.headers).not.toContainEqual({ name: "set-cookie", value: "t=2" });
    s.emit("responseReceived", fx.responseReceived("r1"));
    [a] = s.collector.entries();
    expect(s.collector.entries()[1]?.response?.headers).toEqual([
      { name: "set-cookie", value: "t=2" },
    ]);
    expect(a?.response?.headers).not.toContainEqual({ name: "set-cookie", value: "t=2" });
  });

  it("finds a queued ExtraInfo by status even when another one heads the queue", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", first());
    s.emit("responseReceivedExtraInfo", sc200());
    s.emit("responseReceivedExtraInfo", sc302());
    s.emit("requestWillBeSent", redirect302());
    expect(s.collector.entries()[0]?.response?.headers).toContainEqual({
      name: "set-cookie",
      value: "s=1",
    });
    s.emit("responseReceived", fx.responseReceived("r1"));
    expect(s.collector.entries()[1]?.response?.headers).toEqual([
      { name: "set-cookie", value: "t=2" },
    ]);
  });

  it("does not await request ExtraInfo for the hop after a cached redirect", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", first());
    s.emit("requestWillBeSentExtraInfo", fx.requestExtra("r1", { Cookie: "hop=1" }));
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        timestamp: 100.1,
        redirectResponse: fx.response({ status: 301, fromDiskCache: true }),
      }),
    );
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        timestamp: 100.2,
        redirectResponse: fx.response({ status: 302 }),
      }),
    );
    s.emit("requestWillBeSentExtraInfo", fx.requestExtra("r1", { Cookie: "hop=3" }));
    const [, b, c] = s.collector.entries();
    expect(b?.request.headers).not.toContainEqual({ name: "Cookie", value: "hop=3" });
    expect(c?.request.headers).toEqual([{ name: "Cookie", value: "hop=3" }]);
  });

  it("a throwing listener neither breaks capture nor cancels body fetches", async () => {
    const s = setup();
    s.collector.onChange(() => {
      throw new Error("ui bug");
    });
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ method: "POST", hasPostData: true }));
    s.emit("responseReceived", fx.responseReceived("r1"));
    s.emit("loadingFinished", fx.loadingFinished("r1"));
    await s.flush();
    const methods = s.sent.map((c) => c.method);
    expect(methods).toContain("Network.getRequestPostData");
    expect(methods).toContain("Network.getResponseBody");
    expect(s.collector.entries()[0]?.response?.body).toEqual({ base64: "aGVsbG8=" });
  });

  it("stop() fails pending entries and marks in-flight bodies unavailable, emitting once", async () => {
    const s = setup();
    let release!: (v: unknown) => void;
    s.setRespond(() => new Promise((r) => (release = r)) as never);
    const stop = s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "a" }));
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "b" }));
    s.emit("responseReceived", fx.responseReceived("b"));
    s.emit("loadingFinished", fx.loadingFinished("b"));
    await s.flush();
    s.changes.length = 0;
    stop();
    expect(s.changes).toHaveLength(1);
    const [a, b] = s.collector.entries();
    expect(a).toMatchObject({ state: "failed", error: "detached" });
    expect(b).toMatchObject({
      state: "complete",
      response: { body: { base64: "", unavailable: "detached" } },
    });
    release({ body: "late", base64Encoded: false });
    await s.flush();
    expect(s.collector.entries()[1]?.response?.body?.unavailable).toBe("detached");
  });
});

describe("markIntercept", () => {
  it("flags the current entry as intercepted, then edited", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.collector.markIntercept("r1", { edited: false });
    expect(s.collector.entries()[0]?.flags).toMatchObject({ intercepted: true, edited: false });
    s.collector.markIntercept("r1", { edited: true });
    expect(s.collector.entries()[0]?.flags).toMatchObject({ intercepted: true, edited: true });
    expect(s.changes.at(-1)?.[0]?.flags.edited).toBe(true);
  });

  it("applies a mark that arrives before requestWillBeSent", () => {
    const s = setup();
    s.collector.start(TAB);
    s.collector.markIntercept("r1", { edited: false });
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    expect(s.collector.entries()[0]?.flags).toMatchObject({ intercepted: true, edited: false });
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r2" }));
    expect(s.collector.entries()[1]?.flags.intercepted).toBeUndefined();
  });

  it("an edited mark is never downgraded by a late unedited one", () => {
    const s = setup();
    s.collector.start(TAB);
    s.collector.markIntercept("r1", { edited: true });
    s.collector.markIntercept("r1", { edited: false });
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    expect(s.collector.entries()[0]?.flags).toMatchObject({ intercepted: true, edited: true });
  });
});

describe("markIntercept responseEdited", () => {
  it("flags an edited response, early or late, without downgrading", () => {
    const s = setup();
    s.collector.start(TAB);
    s.collector.markIntercept("r1", { responseEdited: true });
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    expect(s.collector.entries()[0]?.flags).toMatchObject({
      intercepted: true,
      edited: false,
      responseEdited: true,
    });
    s.collector.markIntercept("r1", { edited: true });
    expect(s.collector.entries()[0]?.flags).toMatchObject({ edited: true, responseEdited: true });
  });
});

it("marks an edited response on an entry that already completed", async () => {
  const s = setup();
  s.collector.start(TAB);
  s.emit("requestWillBeSent", fx.requestWillBeSent());
  s.emit("responseReceived", fx.responseReceived("r1"));
  s.emit("loadingFinished", fx.loadingFinished("r1"));
  await s.flush();
  s.collector.markIntercept("r1", { responseEdited: true });
  expect(s.collector.entries()[0]?.flags.responseEdited).toBe(true);
});

describe("response interception support", () => {
  it("exposes response ExtraInfo that arrived before its response, by status", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    expect(s.collector.pendingResponseExtra("r1", 200)).toBeUndefined();
    s.emit("responseReceivedExtraInfo", fx.responseExtra("r1", { "set-cookie": "a=1\nb=2" }));
    expect(s.collector.pendingResponseExtra("r1", 200)?.headers).toEqual({
      "set-cookie": "a=1\nb=2",
    });
    expect(s.collector.pendingResponseExtra("r1", 302)).toBeUndefined();
    expect(s.collector.pendingResponseExtra("nope", 200)).toBeUndefined();
  });

  it("records the delivered headers of an edited response, not the stale ExtraInfo", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.emit("responseReceivedExtraInfo", fx.responseExtra("r1", { "x-orig": "1" }));
    s.collector.markIntercept("r1", { responseEdited: true });
    s.emit("responseReceived", fx.responseReceived("r1", { headers: { "X-Fulfilled": "1" } }));
    expect(s.collector.entries()[0]?.response?.headers).toEqual([
      { name: "X-Fulfilled", value: "1" },
    ]);
  });

  it("ignores ExtraInfo arriving after an edited response", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit("requestWillBeSent", fx.requestWillBeSent());
    s.collector.markIntercept("r1", { responseEdited: true });
    s.emit("responseReceived", fx.responseReceived("r1", { headers: { "X-Fulfilled": "1" } }));
    s.emit("responseReceivedExtraInfo", fx.responseExtra("r1", { "x-orig": "1" }));
    expect(s.collector.entries()[0]?.response?.headers).toEqual([
      { name: "X-Fulfilled", value: "1" },
    ]);
  });
});

it("an explicit responseEdited:false un-marks a failed response edit", () => {
  const s = setup();
  s.collector.start(TAB);
  s.emit("requestWillBeSent", fx.requestWillBeSent());
  s.emit("responseReceivedExtraInfo", fx.responseExtra("r1", { "x-orig": "1" }));
  s.collector.markIntercept("r1", { responseEdited: true });
  s.collector.markIntercept("r1", { responseEdited: false });
  s.emit("responseReceived", fx.responseReceived("r1", { headers: { "X-Delivered": "1" } }));
  const e = s.collector.entries()[0];
  expect(e?.flags).toMatchObject({ intercepted: true, responseEdited: false });
  expect(e?.response?.headers).toEqual([{ name: "x-orig", value: "1" }]);
});

describe("initiator capture and correlation", () => {
  it("normalizes and stores initiator on HistoryEntry and notifies onInitiator", () => {
    const s = setup();
    const seen: Array<{ target: { requestId: string; sessionId?: string }; type: string }> = [];
    const off = s.collector.onInitiator((target, initiator) => {
      seen.push({ target, type: initiator.type });
    });
    s.collector.start(TAB);
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "r1",
        hasUserGesture: true,
        initiator: {
          type: "script",
          stack: {
            callFrames: [
              {
                functionName: "doFetch",
                scriptId: "1",
                url: "https://example.com/app.js",
                lineNumber: 3,
                columnNumber: 8,
              },
            ],
          },
        },
      }),
    );

    const entry = s.collector.entries()[0];
    expect(entry?.initiator).toEqual({
      type: "script",
      hasUserGesture: true,
      frames: [
        {
          functionName: "doFetch",
          url: "https://example.com/app.js",
          lineNumber: 3,
          columnNumber: 8,
        },
      ],
    });
    expect(s.collector.initiatorFor("r1")).toEqual(entry?.initiator);
    expect(seen).toEqual([{ target: { requestId: "r1" }, type: "script" }]);

    off();
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "r2" }));
    expect(seen).toHaveLength(1);
  });

  it("inherits previous hop initiator on redirect when new hop is bare other", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "r1",
        hasUserGesture: true,
        initiator: {
          type: "parser",
          url: "https://example.com/index.html",
          lineNumber: 10,
        },
      }),
    );
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "r1",
        hasUserGesture: false,
        initiator: { type: "other" },
        redirectResponse: fx.responseReceived("r1", { status: 302 }).response,
      }),
    );

    const entries = s.collector.entries();
    expect(entries).toHaveLength(2);
    expect(entries[1]?.initiator).toEqual({
      type: "parser",
      url: "https://example.com/index.html",
      lineNumber: 10,
      hasUserGesture: true,
      inheritedFromRedirect: true,
    });
  });

  it("correlates initiator by sessionId first and falls back within the same tab only", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "r1",
        initiator: { type: "parser", url: "https://example.com/root.html" },
      }),
      { tabId: TAB },
    );
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "r1",
        initiator: { type: "script", url: "https://example.com/worker.js" },
      }),
      { tabId: TAB, sessionId: "w1" },
    );
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "rw",
        initiator: { type: "script", url: "https://example.com/worker-only.js" },
      }),
      { tabId: TAB, sessionId: "w1" },
    );
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "rf",
        initiator: { type: "script", url: "https://example.com/frame-only.js" },
      }),
      { tabId: TAB, sessionId: "frame-1" },
    );

    expect(s.collector.initiatorFor("r1")).toMatchObject({
      type: "parser",
      url: "https://example.com/root.html",
    });
    expect(s.collector.initiatorFor("r1", "w1")).toMatchObject({
      type: "script",
      url: "https://example.com/worker.js",
    });
    // Worker Fetch on root session falls back to worker's initiator within the same tab.
    expect(s.collector.initiatorFor("rw")).toMatchObject({
      type: "script",
      url: "https://example.com/worker-only.js",
    });
    // Non-root session does not fall back across sessions, and root does not fall back to non-worker.
    expect(s.collector.initiatorFor("rw", "other-session")).toBeUndefined();
    expect(s.collector.initiatorFor("rf")).toBeUndefined();

    // Stopping / switching tabs clears initiator correlation so previous tab never leaks.
    const stop = s.collector.start(TAB + 1);
    expect(s.collector.initiatorFor("rw")).toBeUndefined();
    stop();
  });

  it("does not tag inheritedFromRedirect when previous hop was bare other without gesture", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "r-bare",
        hasUserGesture: false,
        initiator: { type: "other" },
      }),
    );
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "r-bare",
        hasUserGesture: false,
        initiator: { type: "other" },
        redirectResponse: fx.responseReceived("r-bare", { status: 302 }).response,
      }),
    );

    const entries = s.collector.entries();
    expect(entries[1]?.initiator).toEqual({ type: "other", hasUserGesture: false });
  });

  it("keeps colliding requestIds across sessions isolated in slots", () => {
    const s = setup();
    s.collector.start(TAB);
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "shared-id",
        initiator: { type: "parser", url: "https://example.com/page.html" },
      }),
      root,
    );
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "shared-id",
        initiator: { type: "script", url: "https://example.com/worker.js" },
      }),
      child,
    );
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({
        requestId: "shared-id",
        initiator: { type: "other" },
        redirectResponse: fx.responseReceived("shared-id", { status: 302 }).response,
      }),
      root,
    );

    const entries = s.collector.entries();
    expect(entries).toHaveLength(3);
    expect(entries[2]?.initiator).toMatchObject({
      type: "parser",
      url: "https://example.com/page.html",
      inheritedFromRedirect: true,
    });
  });
});
