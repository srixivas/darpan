import { describe, expect, it, vi } from "vitest";
import type { Cdp } from "../session/cdp";
import { responseEvent } from "./fixtures";
import {
  COMPRESSED_UNKNOWN,
  loadResponseBody,
  skipReadReason,
  STREAMING,
  toResponseItem,
} from "./response";

const cdpReturning = (r: () => Promise<unknown>) => ({ send: vi.fn(() => r()) }) as unknown as Cdp;

describe("toResponseItem", () => {
  it("builds a response-stage item whose body is still loading", () => {
    const item = toResponseItem({ tabId: 1, sessionId: "F" }, responseEvent(), 7);
    expect(item).toMatchObject({
      id: "F:f1:response",
      stage: "response",
      fetchRequestId: "f1",
      networkId: "n1",
      pausedAt: 7,
      request: { method: "GET", url: "https://example.com/api" },
      response: {
        status: 200,
        statusText: "OK",
        headers: [{ name: "Content-Type", value: "application/json" }],
        body: { base64: "", unavailable: "loading" },
      },
    });
    expect(item.redirect).toBeUndefined();
    expect(item.notes?.[0]).toMatch(/already stored by Chrome/);
    expect(item.setCookies).toBeUndefined();
  });

  it("carries the original Set-Cookie lines read-only", () => {
    const item = toResponseItem({ tabId: 1 }, responseEvent(), 0, ["a=1", "b=2; HttpOnly"]);
    expect(item.setCookies).toEqual(["a=1", "b=2; HttpOnly"]);
  });

  it("a 3xx without Location is not a redirect", () => {
    const item = toResponseItem({ tabId: 1 }, responseEvent({ responseStatusCode: 304 }), 0);
    expect(item.redirect).toBeUndefined();
    expect(item.response?.body?.unavailable).toBe("loading");
  });

  it("flags a 3xx redirect and skips its body", () => {
    const item = toResponseItem(
      { tabId: 1 },
      responseEvent({
        responseStatusCode: 302,
        responseHeaders: [{ name: "Location", value: "/next" }],
      }),
      0,
    );
    expect(item.redirect).toBe(true);
    expect(item.response?.body).toBeUndefined();
    expect(item.notes?.some((n) => /redirect/i.test(n))).toBe(true);
  });

  it("treats a missing status text and headers as empty", () => {
    const e = responseEvent();
    delete e.responseStatusText;
    delete e.responseHeaders;
    const item = toResponseItem({ tabId: 1 }, e, 0);
    expect(item.response).toMatchObject({ statusText: "", headers: [] });
  });
});

describe("loadResponseBody", () => {
  const item = toResponseItem({ tabId: 1 }, responseEvent(), 0);

  it("keeps base64 bodies and encodes text bodies", async () => {
    const b = cdpReturning(() => Promise.resolve({ body: "AAH/", base64Encoded: true }));
    expect(await loadResponseBody(b, item)).toEqual({ body: { base64: "AAH/" }, stuck: false });
    const t = cdpReturning(() => Promise.resolve({ body: "hi", base64Encoded: false }));
    expect((await loadResponseBody(t, item)).body).toEqual({ base64: "aGk=" });
    expect(vi.mocked(t.send)).toHaveBeenCalledWith({ tabId: 1 }, "Fetch.getResponseBody", {
      requestId: "f1",
    });
  });

  it("marks an oversized body unavailable", async () => {
    const b = cdpReturning(() => Promise.resolve({ body: "AAAAAAAA", base64Encoded: true }));
    expect((await loadResponseBody(b, item, { maxBytes: 4 })).body).toEqual({
      base64: "",
      unavailable: "too large to edit (6 bytes)",
    });
  });

  it("marks an unreadable body unavailable", async () => {
    const b = cdpReturning(() => Promise.reject(new Error("nope")));
    expect(await loadResponseBody(b, item)).toEqual({
      body: { base64: "", unavailable: "could not be read: nope" },
      stuck: false,
    });
  });

  it("reports a read that never finishes as stuck", async () => {
    const b = cdpReturning(() => new Promise(() => undefined));
    expect(await loadResponseBody(b, item, { timeoutMs: 5 })).toEqual({
      body: { base64: "", unavailable: "body read timed out" },
      stuck: true,
    });
  });
});

describe("skipReadReason", () => {
  const withHeaders = (headers: Record<string, string>, resourceType = "Fetch") =>
    toResponseItem(
      { tabId: 1 },
      responseEvent({
        resourceType: resourceType as never,
        responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
      }),
      0,
    );

  it.each([
    [{ "Content-Type": "text/event-stream; charset=utf-8" }, "Fetch"],
    [{ "content-type": "multipart/x-mixed-replace; boundary=x" }, "Fetch"],
    [{}, "EventSource"],
    [{}, "Media"],
    [{}, "WebSocket"],
  ])("never reads a streaming body %j %s", (headers, type) => {
    expect(skipReadReason(withHeaders(headers, type))).toBe(STREAMING);
  });

  it("skips a declared length over the cap and reads anything else", () => {
    expect(skipReadReason(withHeaders({ "Content-Length": "11" }), 10)).toBe(
      "too large to edit (11 bytes)",
    );
    expect(skipReadReason(withHeaders({ "Content-Type": "application/json" }))).toBeNull();
  });

  it("never reads a compressed body because its decoded size can't be bounded", () => {
    expect(skipReadReason(withHeaders({ "Content-Encoding": "gzip" }))).toBe(COMPRESSED_UNKNOWN);
    const big = { "Content-Encoding": "br", "Content-Length": "51" };
    expect(skipReadReason(withHeaders(big), 1000)).toBe(COMPRESSED_UNKNOWN);
    // Content-Length is encoded bytes; even a tiny transfer can decode past the cap.
    const small = { "content-encoding": "gzip", "content-length": "50" };
    expect(skipReadReason(withHeaders(small), 1000)).toBe(COMPRESSED_UNKNOWN);
  });

  it("treats an identity encoding as uncompressed", () => {
    expect(skipReadReason(withHeaders({ "Content-Encoding": "identity" }))).toBeNull();
  });

  it("checks every repeated and comma-separated content encoding", () => {
    const repeated = withHeaders({ "Content-Encoding": "identity" });
    repeated.response?.headers.push({ name: "content-encoding", value: "gzip" });
    expect(skipReadReason(repeated)).toBe(COMPRESSED_UNKNOWN);
    expect(skipReadReason(withHeaders({ "Content-Encoding": "identity, br" }))).toBe(
      COMPRESSED_UNKNOWN,
    );
  });

  it("checks all duplicate Content-Type and Content-Length headers", () => {
    const dupType = withHeaders({ "Content-Type": "text/plain" });
    dupType.response?.headers.push({ name: "content-type", value: "text/event-stream" });
    expect(skipReadReason(dupType)).toBe(STREAMING);

    const dupLen = withHeaders({ "Content-Length": "5" });
    dupLen.response?.headers.push({ name: "content-length", value: "25" });
    expect(skipReadReason(dupLen, 10)).toBe("too large to edit (25 bytes)");
  });
});
