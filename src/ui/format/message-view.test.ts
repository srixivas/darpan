import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode, type HttpResponse } from "../../shared/http";
import { TEXT_LIMIT, buildMessageView } from "./message-view";

const res = (body: HttpResponse["body"] | undefined, type = "application/json"): HttpResponse => ({
  status: 200,
  statusText: "OK",
  httpVersion: "HTTP/1.1",
  headers: [{ name: "Content-Type", value: type }],
  ...(body ? { body } : {}),
});

describe("buildMessageView", () => {
  it("splits head and body, pretty prints JSON", () => {
    const v = buildMessageView({
      kind: "response",
      message: res({ base64: bytesToBase64(utf8Encode('{"a":1}')) }),
    });
    expect(v.head).toBe("HTTP/1.1 200 OK\r\nContent-Type: application/json");
    expect(v.body("raw")).toBe('{"a":1}');
    expect(v.body("pretty")).toBe('{\n  "a": 1\n}');
    expect(v.binary).toBe(false);
    expect(v.language).toBe("json");
  });
  it("composes head, a blank line and the body as one document", () => {
    const v = buildMessageView({
      kind: "response",
      message: res({ base64: bytesToBase64(utf8Encode('{"a":1}')) }),
    });
    expect(v.doc("raw")).toBe('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"a":1}');
    expect(v.doc("pretty")).toBe(
      'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\n  "a": 1\n}',
    );
    const bin = buildMessageView({
      kind: "response",
      message: res({ base64: bytesToBase64(new Uint8Array([0, 1, 2, 255])) }, "image/png"),
    });
    expect(bin.doc("hex")).toContain("\r\n\r\n");
    expect(bin.doc("hex")).toContain("00 01 02 ff");
  });
  it("keeps the head and a blank line when there is no body", () => {
    const v = buildMessageView({ kind: "response", message: res(undefined) });
    expect(v.doc("raw")).toBe("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n");
  });
  it("keeps the cap in the composed document", () => {
    const big = new Uint8Array(TEXT_LIMIT * 2).fill(97);
    const v = buildMessageView({ kind: "response", message: res({ base64: bytesToBase64(big) }) });
    expect(v.doc("raw")).toHaveLength(v.head.length + 4 + TEXT_LIMIT);
  });
  it("flags binary bodies and renders hex", () => {
    const v = buildMessageView({
      kind: "response",
      message: res({ base64: bytesToBase64(new Uint8Array([0, 1, 2, 255])) }, "image/png"),
    });
    expect(v.binary).toBe(true);
    expect(v.body("hex")).toContain("00 01 02 ff");
  });
  it("reports truncated and unavailable markers", () => {
    expect(
      buildMessageView({ kind: "response", message: res({ base64: "", truncated: true }) }).marker,
    ).toMatch(/truncated/);
    const u = buildMessageView({
      kind: "response",
      message: res({ base64: "", unavailable: "evicted" }),
    });
    expect(u.marker).toMatch(/evicted/);
    expect(u.body("raw")).toBe("");
  });
  it("tells a fetchable response body from one that is gone for good", () => {
    const lazy = buildMessageView({
      kind: "response",
      message: res({ base64: "", unavailable: "not loaded" }),
    });
    expect(lazy.marker).toMatch(/not loaded.*opened/);
    const final = buildMessageView({
      kind: "response",
      message: res({ base64: "", unavailable: "detached" }),
    });
    expect(final.marker).toBe("Body unavailable: detached");
    const unknown = buildMessageView({
      kind: "response",
      message: res({ base64: "", unavailable: "compressed body size unknown" }),
    });
    expect(unknown.marker).toMatch(/decoded size unknown/);
    const large = buildMessageView({
      kind: "response",
      message: res({ base64: "", unavailable: "too large (11534336 bytes)" }),
    });
    expect(large.marker).toMatch(/11\.0 MB decoded/);
    const huge = buildMessageView({
      kind: "response",
      message: res({ base64: "", unavailable: "too large (99999999 bytes)" }),
    });
    expect(huge.marker).toMatch(/95\.4 MB decoded, over the 32\.0 MB limit/);
    // A request body can't be fetched again, so it never offers to.
    const request = buildMessageView({
      kind: "request",
      message: {
        method: "POST",
        url: "https://example.com/",
        httpVersion: "h2",
        headers: [],
        body: { base64: "", unavailable: "evicted" },
      },
    });
    expect(request.marker).toBe("Body unavailable: evicted");
  });
  it("handles a missing body", () => {
    const v = buildMessageView({ kind: "response", message: res(undefined) });
    expect(v.body("raw")).toBe("");
    expect(v.marker).toBeUndefined();
  });
  it("caps large text bodies, skips pretty printing and says so", () => {
    const big = new Uint8Array(TEXT_LIMIT * 2).fill(97);
    big[0] = 123; // looks like JSON, but must not be parsed
    const v = buildMessageView({ kind: "response", message: res({ base64: bytesToBase64(big) }) });
    expect(v.body("raw")).toHaveLength(TEXT_LIMIT);
    expect(v.body("pretty")).toBe(v.body("raw"));
    expect(v.marker).toMatch(/first 1 MB of 2\.0 MB/);
  });
  it("does not cap bodies at the limit", () => {
    const ok = new Uint8Array(TEXT_LIMIT).fill(97);
    const v = buildMessageView({ kind: "response", message: res({ base64: bytesToBase64(ok) }) });
    expect(v.marker).toBeUndefined();
  });
  it("marks an incomplete request body", () => {
    const v = buildMessageView({
      kind: "request",
      bodyIncomplete: true,
      message: {
        method: "POST",
        url: "https://example.com/",
        httpVersion: "HTTP/1.1",
        headers: [],
        body: { base64: bytesToBase64(utf8Encode("a")) },
      },
    });
    expect(v.marker).toBe("request body incomplete (could not be fully captured)");
  });
});
