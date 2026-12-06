import { describe, expect, it, vi } from "vitest";
import type { Cdp } from "../session/cdp";
import { bytesToBase64, utf8Encode } from "../../shared/http";
import { responseEvent } from "./fixtures";
import {
  isCompressed,
  loadResponseBody,
  readResponseBody,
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

const withHeaders = (headers: Record<string, string>, resourceType = "Fetch") =>
  toResponseItem(
    { tabId: 1 },
    responseEvent({
      resourceType: resourceType as never,
      responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
    }),
    0,
  );

describe("skipReadReason", () => {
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

  it("does not skip a compressed body by header: its decoded size is bounded by a stream read", () => {
    expect(skipReadReason(withHeaders({ "Content-Encoding": "gzip" }))).toBeNull();
    // Content-Length is the encoded size; a tiny transfer can decode past the cap.
    const small = { "content-encoding": "gzip", "content-length": "50" };
    expect(skipReadReason(withHeaders(small), 1000)).toBeNull();
  });

  it("still skips a compressed body whose encoded size is already over the cap", () => {
    const big = { "Content-Encoding": "br", "Content-Length": "1001" };
    expect(skipReadReason(withHeaders(big), 1000)).toBe("too large to edit (1001 bytes)");
  });
});

describe("isCompressed", () => {
  const h = (value: string) => [{ name: "content-encoding", value }];
  it("treats identity and absence as uncompressed", () => {
    expect(isCompressed([])).toBe(false);
    expect(isCompressed(h("identity"))).toBe(false);
    expect(isCompressed(h(""))).toBe(false);
  });
  it("checks every repeated and comma-separated content encoding", () => {
    expect(isCompressed([...h("identity"), ...h("gzip")])).toBe(true);
    expect(isCompressed(h("identity, br"))).toBe(true);
    expect(isCompressed(h("ZSTD"))).toBe(true);
  });
});

describe("skipReadReason duplicates", () => {
  it("checks all duplicate Content-Type and Content-Length headers", () => {
    const dupType = withHeaders({ "Content-Type": "text/plain" });
    dupType.response?.headers.push({ name: "content-type", value: "text/event-stream" });
    expect(skipReadReason(dupType)).toBe(STREAMING);

    const dupLen = withHeaders({ "Content-Length": "5" });
    dupLen.response?.headers.push({ name: "content-length", value: "25" });
    expect(skipReadReason(dupLen, 10)).toBe("too large to edit (25 bytes)");
  });
});

type Chunk = { data: string; base64Encoded?: boolean; eof?: boolean };

/** A fake CDP serving a body stream; every call is recorded. */
function streamCdp(chunks: Chunk[], opts: { refuse?: boolean; failAt?: number } = {}) {
  const sent: Array<{ method: string; params: unknown }> = [];
  let read = 0;
  const cdp = {
    send: vi.fn((_t: unknown, method: string, params: unknown) => {
      sent.push({ method, params });
      if (method === "Fetch.takeResponseBodyAsStream") {
        return opts.refuse
          ? Promise.reject(new Error("not paused"))
          : Promise.resolve({ stream: "h1" });
      }
      if (method === "IO.read") {
        if (read === opts.failAt) return Promise.reject(new Error("timed out"));
        const c = chunks[read++] ?? { data: "", eof: true };
        return Promise.resolve({ base64Encoded: false, eof: false, ...c });
      }
      return Promise.resolve({});
    }),
  } as unknown as Cdp;
  return { cdp, sent, methods: () => sent.map((s) => s.method) };
}

const GZIP = [{ name: "Content-Encoding", value: "gzip" }];
const read = (cdp: Cdp, maxBytes: number, hardMaxBytes: number) =>
  readResponseBody(cdp, { tabId: 1 }, "f1", GZIP, { maxBytes, hardMaxBytes });

describe("readResponseBody on a compressed body", () => {
  it("reads the decoded bytes through a stream, in chunks, and closes it", async () => {
    const s = streamCdp([{ data: '{"a":' }, { data: "1}", eof: true }]);
    const r = await read(s.cdp, 100, 1000);
    expect(r.body).toEqual({ base64: bytesToBase64(utf8Encode('{"a":1}')) });
    expect(r.consumed).toBe(true);
    expect(r.bytes).toEqual(utf8Encode('{"a":1}'));
    expect(s.methods()).toEqual([
      "Fetch.takeResponseBodyAsStream",
      "IO.read",
      "IO.read",
      "IO.close",
    ]);
    expect(s.methods()).not.toContain("Fetch.getResponseBody");
  });

  it("decodes base64 chunks losslessly", async () => {
    const bin = new Uint8Array([0, 255, 128, 10]);
    const s = streamCdp([{ data: bytesToBase64(bin), base64Encoded: true, eof: true }]);
    expect((await read(s.cdp, 100, 1000)).bytes).toEqual(bin);
  });

  it("an empty body is an editable empty body", async () => {
    const s = streamCdp([{ data: "", eof: true }]);
    const r = await read(s.cdp, 100, 1000);
    expect(r.body).toEqual({ base64: "" });
    expect(r.consumed).toBe(true);
  });

  it("keeps a body over the edit cap for a fulfil, marked too large to edit", async () => {
    const s = streamCdp([{ data: "x".repeat(50) }, { data: "x".repeat(50), eof: true }]);
    const r = await read(s.cdp, 60, 1000);
    expect(r.body).toEqual({ base64: "", unavailable: "too large to edit (>60 bytes)" });
    expect(r.bytes?.length).toBe(100);
    expect(r.consumed).toBe(true);
    expect(r.stuck).toBe(false);
  });

  it("names the cap in MB once it is that large", async () => {
    const MB = 1024 * 1024;
    const s = streamCdp([{ data: "x".repeat(2 * MB), eof: true }]);
    const r = await read(s.cdp, MB, 4 * MB);
    expect(r.body.unavailable).toBe("too large to edit (>1 MB)");
  });

  it("stops reading past the hard max and says the request must fail", async () => {
    const s = streamCdp([{ data: "x".repeat(60) }, { data: "x".repeat(60) }, { data: "x" }]);
    const r = await read(s.cdp, 50, 100);
    expect(r.overflow).toBe(true);
    expect(r.consumed).toBe(true);
    expect(r.bytes).toBeUndefined();
    expect(r.body.unavailable).toMatch(/^too large \(>/);
    expect(s.methods().filter((m) => m === "IO.read")).toHaveLength(2);
    expect(s.methods()).toContain("IO.close");
  });

  it("a stream Chrome refuses leaves the pause continuable", async () => {
    const s = streamCdp([], { refuse: true });
    const r = await read(s.cdp, 100, 1000);
    expect(r.consumed).toBeUndefined();
    expect(r.stuck).toBe(false);
    expect(r.body.unavailable).toMatch(/could not be read: .*not paused/);
  });

  it("a read that fails after the stream was taken is stuck and consumed", async () => {
    const s = streamCdp([{ data: "ab" }], { failAt: 1 });
    const r = await read(s.cdp, 100, 1000);
    expect(r.stuck).toBe(true);
    expect(r.consumed).toBe(true);
    expect(r.bytes).toBeUndefined();
    expect(r.body.unavailable).toMatch(/timed out/);
    expect(s.methods()).toContain("IO.close");
  });

  it("an uncompressed body still uses getResponseBody", async () => {
    const cdp = cdpReturning(() => Promise.resolve({ body: "hi", base64Encoded: false }));
    const r = await readResponseBody(cdp, { tabId: 1 }, "f1", [], {});
    expect(r.body).toEqual({ base64: bytesToBase64(utf8Encode("hi")) });
    expect(r.consumed).toBeUndefined();
    expect(vi.mocked(cdp.send).mock.calls[0]?.[1]).toBe("Fetch.getResponseBody");
  });
});
