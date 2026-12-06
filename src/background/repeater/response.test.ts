import type { Protocol } from "devtools-protocol";
import { describe, expect, it, vi } from "vitest";
import { bytesToBase64, utf8Encode } from "../../shared/http";
import { STREAMING } from "../intercept/response";
import type { Cdp } from "../session/cdp";
import {
  buildResponseHeaders,
  captureResponseBody,
  is3xxRedirect,
  isFollowedRedirect,
  resolveHttpVersion,
} from "./response";

const pauseEvent = (
  o: Partial<Protocol.Fetch.RequestPausedEvent> = {},
): Protocol.Fetch.RequestPausedEvent => ({
  requestId: "f1",
  networkId: "n1",
  frameId: "fr",
  resourceType: "Fetch",
  request: {
    url: "https://example.com/api",
    method: "GET",
    headers: {},
    initialPriority: "High",
    referrerPolicy: "no-referrer",
  },
  responseStatusCode: 200,
  responseStatusText: "OK",
  responseHeaders: [{ name: "Content-Type", value: "application/json" }],
  ...o,
});

const cdpReturning = (impl: () => Promise<unknown>) =>
  ({ send: vi.fn(() => impl()) }) as unknown as Cdp;

describe("redirect helpers", () => {
  it("detects 3xx redirects and ignores empty Location values for following", () => {
    expect(is3xxRedirect(302, [{ name: "Location", value: "/next" }])).toBe(true);
    expect(is3xxRedirect(304, [])).toBe(false);
    expect(isFollowedRedirect(302, [{ name: "Location", value: "/next" }])).toBe(true);
    expect(isFollowedRedirect(307, [{ name: "Location", value: "https://example.com/a" }])).toBe(
      true,
    );
    expect(isFollowedRedirect(302, [{ name: "Location", value: "" }])).toBe(false);
    expect(isFollowedRedirect(302, [{ name: "Location", value: "   " }])).toBe(false);
    expect(isFollowedRedirect(304, [{ name: "Location", value: "/next" }])).toBe(false);
  });
});

describe("buildResponseHeaders / resolveHttpVersion", () => {
  it("prefers full wire headers from ExtraInfo and splits Set-Cookie", () => {
    const headers = buildResponseHeaders(pauseEvent(), {
      ":status": "200",
      "content-type": "text/plain",
      "set-cookie": "a=1\nb=2",
    });
    expect(headers).toEqual([
      { name: "content-type", value: "text/plain" },
      { name: "set-cookie", value: "a=1" },
      { name: "set-cookie", value: "b=2" },
    ]);
  });

  it("merges Set-Cookie-only ExtraInfo fixtures with Fetch responseHeaders", () => {
    const headers = buildResponseHeaders(pauseEvent(), { "set-cookie": "sid=1" });
    expect(headers).toEqual([
      { name: "Content-Type", value: "application/json" },
      { name: "set-cookie", value: "sid=1" },
    ]);
  });

  it("resolves httpVersion from protocol or :status pseudo-header fallback", () => {
    expect(resolveHttpVersion("h2", {})).toBe("HTTP/2");
    expect(resolveHttpVersion("h3", {})).toBe("HTTP/3");
    expect(resolveHttpVersion(undefined, { ":status": "200" })).toBe("HTTP/2");
    expect(resolveHttpVersion(undefined, { "content-type": "text/plain" })).toBe("HTTP/1.1");
    expect(resolveHttpVersion(undefined, undefined)).toBe("HTTP/1.1");
  });
});

describe("captureResponseBody", () => {
  it("returns empty body without calling getResponseBody for 304, 204, and HEAD", async () => {
    const cdp = cdpReturning(() => Promise.resolve({ body: "ignored", base64Encoded: false }));
    for (const [method, status] of [
      ["GET", 304],
      ["DELETE", 204],
      ["HEAD", 200],
    ] as const) {
      const res = await captureResponseBody(cdp, { tabId: 1 }, pauseEvent(), {
        method,
        status,
        headers: [{ name: "Content-Length", value: "50" }],
      });
      expect(res).toEqual({ body: { base64: "" }, size: 0, stuck: false, warnings: [] });
    }
    expect(vi.mocked(cdp.send)).not.toHaveBeenCalled();
  });

  it("skips redirects and streaming bodies, reads compressed ones, and captures binary base64", async () => {
    const cdp = cdpReturning(() =>
      Promise.resolve({ body: bytesToBase64(new Uint8Array([1, 2, 3])), base64Encoded: true }),
    );
    expect(
      await captureResponseBody(cdp, { tabId: 1 }, pauseEvent(), {
        method: "GET",
        status: 302,
        headers: [{ name: "Location", value: "/x" }],
      }),
    ).toEqual({ size: 0, stuck: false, warnings: [] });

    expect(
      await captureResponseBody(cdp, { tabId: 1 }, pauseEvent(), {
        method: "GET",
        status: 200,
        headers: [{ name: "Content-Type", value: "text/event-stream" }],
      }),
    ).toEqual({
      body: { base64: "", unavailable: STREAMING },
      size: 0,
      stuck: false,
      warnings: [],
    });

    // The repeater's own sends read a compressed body too: it can't affect a page.
    const br = await captureResponseBody(cdp, { tabId: 1 }, pauseEvent(), {
      method: "GET",
      status: 200,
      headers: [{ name: "Content-Encoding", value: "br" }],
    });
    expect(br.body).toEqual({ base64: bytesToBase64(new Uint8Array([1, 2, 3])) });

    const ok = await captureResponseBody(cdp, { tabId: 1 }, pauseEvent(), {
      method: "GET",
      status: 200,
      headers: [],
    });
    expect(ok).toEqual({
      body: { base64: bytesToBase64(new Uint8Array([1, 2, 3])) },
      size: 3,
      stuck: false,
      warnings: [],
    });
    expect(utf8Encode("x").length).toBe(1);
  });
});
