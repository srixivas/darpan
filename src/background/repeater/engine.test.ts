import type { Protocol } from "devtools-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bytesToBase64, utf8Encode } from "../../shared/http";
import { STREAMING } from "../intercept/response";
import { CdpError, CdpTimeoutError, type Cdp, type CdpTarget } from "../session/cdp";
import { createRepeaterEngine } from "./engine";

type Sent = { target: CdpTarget; method: string; params?: Record<string, unknown> };
type Handler = (t: CdpTarget, p: unknown) => void;

function harness(
  opts: {
    tabId?: number | null;
    tabUrl?: string | null;
    tabUrlThrows?: boolean;
    maxBodyBytes?: number;
    readTimeoutMs?: number;
  } = {},
) {
  const handlers = new Map<string, Set<Handler>>();
  const detaches = new Set<(t: CdpTarget, r: string) => void>();
  const sent: Sent[] = [];
  let tabId: number | null = opts.tabId === undefined ? 1 : opts.tabId;
  let tabUrl: string | null = opts.tabUrl === undefined ? "https://example.com/" : opts.tabUrl;
  let clock = 1000;
  let seq = 1;
  let onCommand: (s: Sent) => Promise<unknown> = async (s) => {
    if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr-main" } } };
    if (s.method === "Page.createIsolatedWorld") return { executionContextId: 42 };
    if (s.method === "Runtime.evaluate") return { result: { type: "string", value: "ok" } };
    if (s.method === "Fetch.getResponseBody") return { body: "hello", base64Encoded: false };
    return {};
  };

  const cdp = {
    send: (target: CdpTarget, method: string, params?: Record<string, unknown>) => {
      const s: Sent = params ? { target, method, params } : { target, method };
      sent.push(s);
      return onCommand(s);
    },
    on: (method: string, h: Handler) => {
      const set = handlers.get(method) ?? new Set();
      handlers.set(method, set.add(h));
      return () => set.delete(h);
    },
    onDetach: (h: (t: CdpTarget, r: string) => void) => (detaches.add(h), () => detaches.delete(h)),
  } as unknown as Cdp;

  const emit = (method: string, target: CdpTarget, p: unknown) => {
    handlers.get(method)?.forEach((h) => h(target, p));
  };

  const engine = createRepeaterEngine({
    cdp,
    tabId: () => tabId,
    tabUrl: () => {
      if (opts.tabUrlThrows) throw new Error("No tab with id: 1");
      return tabUrl;
    },
    now: () => clock,
    makeToken: () => `tok${seq++}`,
    ...(opts.maxBodyBytes !== undefined && { maxBodyBytes: opts.maxBodyBytes }),
    ...(opts.readTimeoutMs !== undefined && { readTimeoutMs: opts.readTimeoutMs }),
    log: vi.fn(),
  });

  return {
    engine,
    sent,
    emit,
    emitDetach: (target: CdpTarget = { tabId: 1 }) =>
      detaches.forEach((h) => h(target, "target_closed")),
    setTab: (id: number | null, url: string | null = tabUrl) => {
      tabId = id;
      tabUrl = url;
    },
    setClock: (ms: number) => (clock = ms),
    setCommand: (fn: typeof onCommand) => (onCommand = fn),
    pause: (
      o: Partial<Protocol.Fetch.RequestPausedEvent> & { url?: string; method?: string } = {},
      target: CdpTarget = { tabId: 1 },
    ) => {
      const { url, method, ...rest } = o;
      emit("Fetch.requestPaused", target, {
        requestId: "f1",
        networkId: "n1",
        frameId: "fr-main",
        resourceType: "Fetch",
        request: {
          url: url ?? "https://example.com/api?__darpan=tok1",
          method: method ?? "GET",
          headers: { Accept: "*/*" },
          initialPriority: "High",
          referrerPolicy: "no-referrer",
        },
        ...rest,
      } satisfies Protocol.Fetch.RequestPausedEvent);
    },
  };
}

afterEach(() => vi.useRealTimers());

describe("repeater engine validation and errors", () => {
  it("fails immediately when not attached to a tab", async () => {
    const h = harness({ tabId: null });
    const res = await h.engine.send("GET / HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(res).toMatchObject({ status: 0, size: 0, error: "not attached to a tab" });
    expect(h.sent).toEqual([]);
  });

  it("resolves with an error result (never rejects) when the tab URL lookup throws", async () => {
    const h = harness({ tabUrlThrows: true });
    const res = await h.engine.send("GET / HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(res).toMatchObject({ status: 0, error: "No tab with id: 1" });
    expect(h.sent).toEqual([]);
  });

  it("fails immediately on malformed raw requests without touching CDP", async () => {
    const h = harness();
    const res = await h.engine.send("garbage", { followRedirects: false });
    expect(res.status).toBe(0);
    expect(res.error).toMatch(/line 1/);
    expect(h.sent).toEqual([]);
  });

  it("fails fast when page fetch is blocked before reaching Fetch", async () => {
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        return { result: { type: "string", value: "__darpan_err:TypeError: Failed to fetch" } };
      }
      return {};
    });
    const res = await h.engine.send("GET /api HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
      timeoutMs: 10_000,
    });
    expect(res.error).toContain("TypeError: Failed to fetch");
    expect(h.sent.some((s) => s.method === "Fetch.disable")).toBe(true);
  });
});

describe("repeater engine request and response flow", () => {
  it("runs marker fetch in isolated world, strips marker/Host/CL, pairs Set-Cookie & ExtraInfo, and disables Fetch", async () => {
    const h = harness({ tabUrl: "http://localhost:3000/" });
    const baseCommand = async (s: Sent) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 9 };
      if (s.method === "Runtime.evaluate") {
        expect(s.params?.expression).toContain("http://localhost:3000/echo?a=1&__darpan=tok1");
        queueMicrotask(() => {
          h.pause({ url: "http://localhost:3000/echo?a=1&__darpan=tok1" });
        });
        // Cross-origin CORS failure on page side must be ignored after Fetch captured it.
        return { result: { type: "string", value: "__darpan_err:TypeError: Failed to fetch" } };
      }
      if (s.method === "Fetch.continueRequest") {
        h.emit(
          "Network.requestWillBeSentExtraInfo",
          { tabId: 1 },
          {
            requestId: "n1",
            headers: {
              host: "localhost:3000",
              "content-length": "0",
              "x-custom": "yes",
              "sec-fetch-site": "same-origin",
              cookie: "jar=1",
            },
          },
        );
        h.emit(
          "Network.responseReceivedExtraInfo",
          { tabId: 1 },
          {
            requestId: "n1",
            statusCode: 200,
            headers: {
              ":status": "200",
              "content-type": "application/json",
              "set-cookie": "sid=abc; HttpOnly\ntheme=dark",
            },
          },
        );
        h.pause({
          url: "http://localhost:3000/echo?a=1",
          responseStatusCode: 200,
          responseStatusText: "OK",
          responseHeaders: [{ name: "content-type", value: "application/json" }],
        });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") {
        return { body: '{"ok":true}', base64Encoded: false };
      }
      if (s.method === "Fetch.continueResponse") {
        h.setClock(1045);
        h.emit(
          "Network.responseReceived",
          { tabId: 1 },
          {
            requestId: "n1",
            response: { protocol: "h2", status: 200, statusText: "OK", headers: {} },
          },
        );
        return {};
      }
      return {};
    };
    h.setCommand(baseCommand);

    const raw =
      "DELETE http://localhost:3000/echo?a=1 HTTP/1.1\r\n" +
      "Host: spoofed.example\r\n" +
      "Content-Length: 99\r\n" +
      "X-Custom: yes\r\n" +
      "Sec-Fetch-Site: none\r\n\r\n";
    const res = await h.engine.send(raw, { followRedirects: false });

    const methods = h.sent.map((s) => s.method);
    expect(methods).not.toContain("Runtime.enable");
    expect(methods).not.toContain("Page.enable");
    expect(methods[0]).toBe("Fetch.enable");
    expect(h.sent[0]?.params).toEqual({
      patterns: [
        { urlPattern: "*__darpan=*", requestStage: "Request" },
        { urlPattern: "*__darpan=*", requestStage: "Response" },
      ],
    });
    expect(methods.at(-1)).toBe("Fetch.disable");

    const cont = h.sent.find((s) => s.method === "Fetch.continueRequest")?.params;
    expect(cont).toEqual({
      requestId: "f1",
      url: "http://localhost:3000/echo?a=1",
      method: "DELETE",
      headers: [
        { name: "X-Custom", value: "yes" },
        { name: "Sec-Fetch-Site", value: "none" },
      ],
      postData: "",
      interceptResponse: true,
    });

    expect(res).toEqual({
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/2",
      headers: [
        { name: "content-type", value: "application/json" },
        { name: "set-cookie", value: "sid=abc; HttpOnly" },
        { name: "set-cookie", value: "theme=dark" },
      ],
      body: { base64: bytesToBase64(utf8Encode('{"ok":true}')) },
      timings: { sentAt: 1000, ms: 45 },
      size: 11,
      warnings: [
        "Host header ignored: Chrome derives it from the URL",
        "Content-Length removed: Chrome sets it from the body (0 bytes)",
        'Header "Sec-Fetch-Site" was overridden on the wire (sent "none", wire "same-origin")',
        "Chrome added headers on the wire: cookie",
      ],
    });
  });

  it("preserves binary bodies losslessly as base64 and sends base64 postData", async () => {
    const h = harness();
    const binaryB64 = bytesToBase64(new Uint8Array([0x00, 0xff, 0x10, 0x80]));
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause());
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest") {
        h.pause({ responseStatusCode: 200, responseStatusText: "OK", responseHeaders: [] });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: binaryB64, base64Encoded: true };
      return {};
    });

    const res = await h.engine.send("POST /bin HTTP/1.1\r\nHost: example.com\r\n\r\npayload", {
      followRedirects: false,
    });
    const cont = h.sent.find((s) => s.method === "Fetch.continueRequest")?.params;
    expect(cont?.postData).toBe(bytesToBase64(utf8Encode("payload")));
    expect(res.body).toEqual({ base64: binaryB64 });
    expect(res.size).toBe(4);
  });

  it("ignores Runtime.evaluate 5s CdpTimeoutError once Fetch already saw the request", async () => {
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        h.pause();
        throw new CdpTimeoutError("Runtime.evaluate", 5000);
      }
      if (s.method === "Fetch.continueRequest") {
        queueMicrotask(() => {
          h.pause({ responseStatusCode: 200, responseStatusText: "OK", responseHeaders: [] });
        });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "slow-ok", base64Encoded: false };
      return {};
    });

    const res = await h.engine.send("GET /slow HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(res.error).toBeUndefined();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ base64: bytesToBase64(utf8Encode("slow-ok")) });
  });

  it("uses the attached tab scheme for origin-form requests", async () => {
    const h = harness({ tabUrl: "http://localhost:3000/page" });
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause({ url: "http://localhost:3000/echo?__darpan=tok1" }));
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest") {
        h.pause({ responseStatusCode: 200, responseStatusText: "OK", responseHeaders: [] });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "ok", base64Encoded: false };
      return {};
    });
    const res = await h.engine.send("GET /echo HTTP/1.1\r\nHost: localhost:3000\r\n\r\n", {
      followRedirects: false,
    });
    expect(res.status).toBe(200);
    expect(res.warnings).toEqual([]);
    expect(h.sent.find((s) => s.method === "Fetch.continueRequest")?.params?.url).toBe(
      "http://localhost:3000/echo",
    );
  });

  it("uses opts.scheme when provided instead of the attached tab scheme", async () => {
    const h = harness({ tabUrl: "https://example.com/page" });
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause({ url: "http://localhost:3000/echo?__darpan=tok1" }));
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest") {
        h.pause({ responseStatusCode: 200, responseStatusText: "OK", responseHeaders: [] });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "ok", base64Encoded: false };
      return {};
    });
    const res = await h.engine.send("GET /echo HTTP/1.1\r\nHost: localhost:3000\r\n\r\n", {
      followRedirects: false,
      scheme: "http",
    });
    expect(res.status).toBe(200);
    expect(h.sent.find((s) => s.method === "Fetch.continueRequest")?.params?.url).toBe(
      "http://localhost:3000/echo",
    );
  });
});

describe("repeater engine P3b limits and redirects", () => {
  it("skips getResponseBody for streaming responses and streams compressed ones", async () => {
    const h = harness();
    const runWith = async (headers: Array<{ name: string; value: string }>, token: string) => {
      h.sent.length = 0;
      h.setCommand(async (s) => {
        if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
        if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (s.method === "Runtime.evaluate") {
          queueMicrotask(() => h.pause({ url: `https://example.com/s?__darpan=${token}` }));
          return { result: { type: "string", value: "ok" } };
        }
        if (s.method === "Fetch.continueRequest") {
          h.pause({ responseStatusCode: 200, responseStatusText: "OK", responseHeaders: headers });
          return {};
        }
        if (s.method === "Fetch.takeResponseBodyAsStream") return { stream: "s1" };
        if (s.method === "IO.read") return { data: "decoded", base64Encoded: false, eof: true };
        return {};
      });
      return h.engine.send("GET /s HTTP/1.1\r\nHost: example.com\r\n\r\n", {
        followRedirects: false,
      });
    };

    const sse = await runWith([{ name: "Content-Type", value: "text/event-stream" }], "tok1");
    expect(sse.body).toEqual({ base64: "", unavailable: STREAMING });
    expect(h.sent.some((s) => s.method === "Fetch.getResponseBody")).toBe(false);

    const gz = await runWith([{ name: "Content-Encoding", value: "gzip" }], "tok2");
    expect(gz.body).toEqual({ base64: bytesToBase64(utf8Encode("decoded")) });
    expect(h.sent.some((s) => s.method === "Fetch.getResponseBody")).toBe(false);
    // The taken stream can't be continued, so the pause ends with the decoded body fulfilled.
    expect(h.sent.some((s) => s.method === "Fetch.continueResponse")).toBe(false);
    const fulfil = h.sent.find((s) => s.method === "Fetch.fulfillRequest");
    expect(fulfil?.params).toMatchObject({
      body: bytesToBase64(utf8Encode("decoded")),
      responseHeaders: [{ name: "Content-Length", value: "7" }],
    });
  });

  it("enforces maxBodyBytes on declared Content-Length and decoded bodies, and skips HEAD/204 reads", async () => {
    const h = harness({ maxBodyBytes: 4 });
    const runWith = async (
      raw: string,
      token: string,
      status: number,
      headers: Array<{ name: string; value: string }>,
      bodyText = "12345",
    ) => {
      h.sent.length = 0;
      h.setCommand(async (s) => {
        if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
        if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (s.method === "Runtime.evaluate") {
          queueMicrotask(() => h.pause({ url: `https://example.com/x?__darpan=${token}` }));
          return { result: { type: "string", value: "ok" } };
        }
        if (s.method === "Fetch.continueRequest") {
          h.pause({
            responseStatusCode: status,
            responseStatusText: "OK",
            responseHeaders: headers,
          });
          return {};
        }
        if (s.method === "Fetch.getResponseBody") return { body: bodyText, base64Encoded: false };
        return {};
      });
      return h.engine.send(raw, { followRedirects: false });
    };

    const bigHeader = await runWith("GET /x HTTP/1.1\r\nHost: example.com\r\n\r\n", "tok1", 200, [
      { name: "Content-Length", value: "5" },
    ]);
    expect(bigHeader.body?.unavailable).toMatch(/too large/);
    expect(bigHeader.size).toBe(0);
    expect(h.sent.some((s) => s.method === "Fetch.getResponseBody")).toBe(false);

    const bigDecoded = await runWith(
      "GET /x HTTP/1.1\r\nHost: example.com\r\n\r\n",
      "tok2",
      200,
      [],
      "12345",
    );
    expect(bigDecoded.body?.unavailable).toMatch(/too large/);
    expect(bigDecoded.size).toBe(0);

    const headRes = await runWith("HEAD /x HTTP/1.1\r\nHost: example.com\r\n\r\n", "tok3", 200, [
      { name: "Content-Length", value: "999" },
    ]);
    expect(headRes.body).toEqual({ base64: "" });
    expect(h.sent.some((s) => s.method === "Fetch.getResponseBody")).toBe(false);

    const noContent = await runWith(
      "DELETE /x HTTP/1.1\r\nHost: example.com\r\n\r\n",
      "tok4",
      204,
      [],
    );
    expect(noContent.body).toEqual({ base64: "" });
    expect(h.sent.some((s) => s.method === "Fetch.getResponseBody")).toBe(false);
  });

  it("terminates with Fetch.failRequest when getResponseBody times out (stuck read)", async () => {
    vi.useFakeTimers();
    const h = harness({ readTimeoutMs: 50 });
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause());
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest") {
        h.pause({ responseStatusCode: 200, responseStatusText: "OK", responseHeaders: [] });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return new Promise(() => undefined);
      return {};
    });

    const p = h.engine.send("GET /hang HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    await vi.advanceTimersByTimeAsync(50);
    const res = await p;
    expect(res.body).toEqual({ base64: "", unavailable: "body read timed out" });
    expect(res.warnings).toContain("Response body read timed out; request terminated");
    expect(h.sent.some((s) => s.method === "Fetch.failRequest")).toBe(true);
    expect(h.sent.some((s) => s.method === "Fetch.continueResponse")).toBe(false);
  });

  it("skips getResponseBody on 3xx when followRedirects is false and follows hops when true", async () => {
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause({ url: "https://example.com/r?__darpan=tok1" }));
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest") {
        h.emit(
          "Network.responseReceivedExtraInfo",
          { tabId: 1 },
          {
            requestId: "n1",
            statusCode: 302,
            headers: { location: "/next", "set-cookie": "r=1" },
          },
        );
        h.pause({
          requestId: "f1",
          responseStatusCode: 302,
          responseStatusText: "Found",
          responseHeaders: [{ name: "Location", value: "/next" }],
        });
        return {};
      }
      return {};
    });

    const manual = await h.engine.send("GET /r HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(manual.status).toBe(302);
    expect(manual.body).toBeUndefined();
    expect(manual.headers).toContainEqual({ name: "set-cookie", value: "r=1" });
    expect(h.sent.some((s) => s.method === "Fetch.getResponseBody")).toBe(false);

    h.sent.length = 0;
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause({ url: "https://example.com/r?__darpan=tok2" }));
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && s.params?.requestId === "f1") {
        h.pause({
          requestId: "f1",
          responseStatusCode: 302,
          responseStatusText: "Found",
          responseHeaders: [{ name: "Location", value: "/next" }],
        });
        return {};
      }
      if (s.method === "Fetch.continueResponse" && s.params?.requestId === "f1") {
        h.pause({
          requestId: "f2",
          redirectedRequestId: "f1",
          url: "https://example.com/next",
        });
        return {};
      }
      if (s.method === "Fetch.continueRequest" && s.params?.requestId === "f2") {
        h.pause({
          requestId: "f2",
          responseStatusCode: 200,
          responseStatusText: "OK",
          responseHeaders: [{ name: "Content-Type", value: "text/plain" }],
        });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "final", base64Encoded: false };
      return {};
    });

    const followed = await h.engine.send("GET /r HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: true,
    });
    expect(followed.status).toBe(200);
    expect(followed.body).toEqual({ base64: bytesToBase64(utf8Encode("final")) });
    expect(h.sent.at(-1)?.method).toBe("Fetch.disable");
  });
});

describe("repeater engine never-hang, concurrency, and detach", () => {
  it("fails held pauses on timeout and disables Fetch cleanly", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        h.pause();
        return new Promise(() => undefined);
      }
      if (s.method === "Fetch.continueRequest") return new Promise(() => undefined);
      return {};
    });

    const p = h.engine.send("GET /slow HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(200);
    const res = await p;
    expect(res.error).toBe("request timed out after 200 ms");
    expect(h.sent.some((s) => s.method === "Fetch.failRequest")).toBe(true);
    expect(h.sent.at(-1)?.method).toBe("Fetch.disable");
  });

  it("terminates stuck body reads when overall send timeout fires", async () => {
    vi.useFakeTimers();
    const h = harness({ readTimeoutMs: 10_000 });
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause());
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest") {
        h.pause({ responseStatusCode: 200, responseStatusText: "OK", responseHeaders: [] });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return new Promise(() => undefined);
      return {};
    });

    const p = h.engine.send("GET /stuck HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
      timeoutMs: 100,
    });
    await vi.advanceTimersByTimeAsync(100);
    const res = await p;
    expect(res.error).toBe("request timed out after 100 ms");
    expect(h.sent).toContainEqual({
      target: { tabId: 1 },
      method: "Fetch.failRequest",
      params: { requestId: "f1", errorReason: "BlockedByClient" },
    });
  });

  it("settles in-flight sends immediately when debugger detaches", async () => {
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.emitDetach({ tabId: 1 }));
        return new Promise(() => undefined);
      }
      return {};
    });

    const res = await h.engine.send("GET / HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(res.error).toBe("debugger detached");
  });

  it("handles concurrent sends and disables Fetch only after the last send finishes", async () => {
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        const expr = String(s.params?.expression ?? "");
        const tok = expr.includes("tok1") ? "tok1" : "tok2";
        const id = tok === "tok1" ? "f1" : "f2";
        const nid = tok === "tok1" ? "n1" : "n2";
        queueMicrotask(() =>
          h.pause({ requestId: id, networkId: nid, url: `https://example.com/?__darpan=${tok}` }),
        );
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest") {
        const id = String(s.params?.requestId);
        const nid = id === "f1" ? "n1" : "n2";
        const delay = id === "f1" ? 20 : 5;
        setTimeout(() => {
          h.pause({
            requestId: id,
            networkId: nid,
            responseStatusCode: id === "f1" ? 201 : 202,
            responseStatusText: "OK",
            responseHeaders: [],
          });
        }, delay);
        return {};
      }
      if (s.method === "Fetch.getResponseBody") {
        return { body: s.params?.requestId === "f1" ? "one" : "two", base64Encoded: false };
      }
      return {};
    });

    const p1 = h.engine.send("GET /1 HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    const p2 = h.engine.send("GET /2 HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    const r2 = await p2;
    expect(r2.status).toBe(202);
    expect(h.sent.some((s) => s.method === "Fetch.disable")).toBe(false);

    const r1 = await p1;
    expect(r1.status).toBe(201);
    expect(h.sent.filter((s) => s.method === "Fetch.disable")).toHaveLength(1);
  });

  it("handles network errors at response stage without leaving pauses hung", async () => {
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause());
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && s.params?.url) {
        h.pause({ responseErrorReason: "ConnectionRefused" });
        return {};
      }
      return {};
    });

    const res = await h.engine.send("GET /down HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(res.error).toBe("network error: ConnectionRefused");
    expect(h.sent.filter((s) => s.method === "Fetch.continueRequest")).toHaveLength(2);
    expect(h.sent.at(-1)?.method).toBe("Fetch.disable");
  });

  it("falls back to plain continue if edited Fetch.continueRequest fails", async () => {
    const h = harness();
    let failFirstContinue = true;
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause());
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && failFirstContinue) {
        failFirstContinue = false;
        throw new Error("Invalid header");
      }
      return {};
    });

    const res = await h.engine.send("GET /bad HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(res.error).toContain("Invalid header");
    expect(h.sent.filter((s) => s.method === "Fetch.continueRequest")).toHaveLength(2);
    expect(h.sent.at(-1)?.method).toBe("Fetch.disable");
  });

  it("auto-continues late pauses arriving after a send has timed out", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") return new Promise(() => undefined);
      return {};
    });

    const p = h.engine.send("GET /late HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
      timeoutMs: 100,
    });
    await vi.advanceTimersByTimeAsync(100);
    const res = await p;
    expect(res.error).toBe("request timed out after 100 ms");

    h.sent.length = 0;
    h.pause({ requestId: "f-late", url: "https://example.com/late?__darpan=tok1" });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sent).toContainEqual({
      target: { tabId: 1 },
      method: "Fetch.continueRequest",
      params: { requestId: "f-late" },
    });

    h.sent.length = 0;
    h.pause({
      requestId: "f-late",
      responseStatusCode: 200,
      responseStatusText: "OK",
      responseHeaders: [],
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sent).toContainEqual({
      target: { tabId: 1 },
      method: "Fetch.continueResponse",
      params: { requestId: "f-late" },
    });
  });

  it("settles cleanly when fetch completes without reaching Fetch or when redirects fail", async () => {
    const h = harness();
    // Request bypassed Fetch (e.g. Service Worker intercepted before Fetch)
    const bypassed = await h.engine.send("GET /sw HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(bypassed.error).toContain("without reaching Fetch");

    // Cross-origin 3xx CORS failure via Network.loadingFailed while awaitingRedirect
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause({ url: "https://example.com/r?__darpan=tok2" }));
        return new Promise(() => undefined);
      }
      if (s.method === "Fetch.continueRequest") {
        h.pause({
          requestId: "f1",
          responseStatusCode: 302,
          responseStatusText: "Found",
          responseHeaders: [{ name: "Location", value: "https://other.example/x" }],
        });
        return {};
      }
      if (s.method === "Fetch.continueResponse") {
        h.emit(
          "Network.loadingFailed",
          { tabId: 1 },
          {
            requestId: "n1",
            errorText: "net::ERR_FAILED",
            corsErrorStatus: { corsError: "MissingAllowOriginHeader", failedParameter: "" },
          },
        );
        return {};
      }
      return {};
    });
    const corsRedir = await h.engine.send("GET /r HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: true,
    });
    expect(corsRedir.error).toContain("MissingAllowOriginHeader");
    expect(h.sent.at(-1)?.method).toBe("Fetch.disable");

    // Invalid Location not followed by Chrome (evaluateFetch resolves ok while awaitingRedirect)
    let resolveEval!: (v: unknown) => void;
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause({ url: "https://example.com/r?__darpan=tok3" }));
        return new Promise((r) => (resolveEval = r));
      }
      if (s.method === "Fetch.continueRequest") {
        h.pause({
          requestId: "f1",
          responseStatusCode: 302,
          responseStatusText: "Found",
          responseHeaders: [{ name: "Location", value: "://bad" }],
        });
        return {};
      }
      if (s.method === "Fetch.continueResponse") {
        resolveEval({ result: { type: "string", value: "ok" } });
        return {};
      }
      return {};
    });
    const unfollowed = await h.engine.send("GET /r HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: true,
    });
    expect(unfollowed.error).toBe("redirect was not followed by Chrome");
  });

  it("does not retry stale context after seenRequest and ignores duplicate marker pauses", async () => {
    const h = harness();
    let evalCalls = 0;
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        evalCalls++;
        h.pause({ url: "https://example.com/post?__darpan=tok1" });
        // Duplicate marker pause must be auto-continued without re-running handleRequestStage.
        h.pause({ requestId: "f-dup", url: "https://example.com/post?__darpan=tok1" });
        throw new CdpError("Runtime.evaluate", "Execution context was destroyed.", -32000);
      }
      return {};
    });
    const res = await h.engine.send("POST /post HTTP/1.1\r\nHost: example.com\r\n\r\nbody", {
      followRedirects: false,
    });
    expect(evalCalls).toBe(1);
    expect(res.error).toContain("Execution context was destroyed");
    expect(h.sent).toContainEqual({
      target: { tabId: 1 },
      method: "Fetch.continueRequest",
      params: { requestId: "f-dup" },
    });
  });

  it("isolates requestIds across root and child sessions and settles on onSessionChange", async () => {
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => {
          h.pause(
            { requestId: "shared-id", url: "https://example.com/a?__darpan=tok1" },
            { tabId: 1 },
          );
          // Child session pause with the exact same requestId must NOT collide with root job.
          h.pause(
            {
              requestId: "shared-id",
              responseStatusCode: 500,
              responseStatusText: "Err",
              responseHeaders: [],
            },
            { tabId: 1, sessionId: "F1" },
          );
        });
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && s.params?.url) {
        h.pause(
          {
            requestId: "shared-id",
            responseStatusCode: 200,
            responseStatusText: "OK",
            responseHeaders: [],
          },
          { tabId: 1 },
        );
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "root-ok", base64Encoded: false };
      return {};
    });

    const ok = await h.engine.send("GET /a HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(ok.status).toBe(200);
    expect(h.sent).toContainEqual({
      target: { tabId: 1, sessionId: "F1" },
      method: "Fetch.continueResponse",
      params: { requestId: "shared-id" },
    });

    // onSessionChange settles active job on tab switch and invalidates isolated world cache.
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 2 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.engine.onSessionChange(2));
        return new Promise(() => undefined);
      }
      return {};
    });
    const switched = await h.engine.send("GET /b HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: false,
    });
    expect(switched.error).toBe("debugger detached");
  });

  it("handles byNetworkId redirect response fallback and cleans up wildcard pattern", async () => {
    const h = harness();
    h.setCommand(async (s) => {
      if (s.method === "Page.getFrameTree") return { frameTree: { frame: { id: "fr" } } };
      if (s.method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (s.method === "Runtime.evaluate") {
        queueMicrotask(() => h.pause({ url: "https://example.com/r?__darpan=tok1" }));
        return { result: { type: "string", value: "ok" } };
      }
      if (s.method === "Fetch.continueRequest" && s.params?.requestId === "f1") {
        h.pause({
          requestId: "f1",
          networkId: "n1",
          responseStatusCode: 302,
          responseStatusText: "Found",
          responseHeaders: [{ name: "Location", value: "/final" }],
        });
        return {};
      }
      if (s.method === "Fetch.continueResponse" && s.params?.requestId === "f1") {
        // Hop 2 arrives directly at response stage via same networkId without a request pause.
        h.pause({
          requestId: "f2",
          networkId: "n1",
          url: "https://example.com/final",
          responseStatusCode: 200,
          responseStatusText: "OK",
          responseHeaders: [],
        });
        return {};
      }
      if (s.method === "Fetch.getResponseBody") return { body: "via-netid", base64Encoded: false };
      return {};
    });

    const res = await h.engine.send("GET /r HTTP/1.1\r\nHost: example.com\r\n\r\n", {
      followRedirects: true,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ base64: bytesToBase64(utf8Encode("via-netid")) });
    expect(h.sent.at(-1)?.method).toBe("Fetch.disable");
  });
});
