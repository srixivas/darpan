import { describe, expect, it } from "vitest";
import { bytesToBase64, serializeRequest, utf8Encode, type HttpRequest } from "../../shared/http";
import { buildContinue } from "./edit";
import type { PausedItem } from "./types";

const b64 = (s: string): string => bytesToBase64(utf8Encode(s));

function item(request: Partial<HttpRequest> = {}): PausedItem {
  return {
    id: "root:f1",
    stage: "request",
    fetchRequestId: "f1",
    target: { tabId: 1 },
    resourceType: "Fetch",
    pausedAt: 0,
    request: {
      method: "POST",
      url: "https://example.com/api?x=1",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Accept", value: "*/*" },
        { name: "Content-Type", value: "text/plain" },
      ],
      body: { base64: b64("hello") },
      ...request,
    },
  };
}

const raw = (it: PausedItem): string => serializeRequest(it.request);

function ok(it: PausedItem, text: string) {
  const r = buildContinue(it, text);
  if (!r.ok) throw new Error(r.error);
  return r;
}

describe("buildContinue", () => {
  it("an unchanged request is a plain continue", () => {
    const it0 = item();
    expect(ok(it0, raw(it0))).toEqual({
      ok: true,
      params: { requestId: "f1" },
      edited: false,
      warnings: [],
    });
  });

  it("adding and removing headers sends the full list without Host", () => {
    const it0 = item();
    const text = raw(it0)
      .replace("Accept: */*\r\n", "")
      .replace("Content-Type", "X-Custom: 1\r\nContent-Type");
    const r = ok(it0, text);
    expect(r.edited).toBe(true);
    expect(r.params).toEqual({
      requestId: "f1",
      headers: [
        { name: "X-Custom", value: "1" },
        { name: "Content-Type", value: "text/plain" },
      ],
    });
    expect(r.warnings).toEqual([]);
  });

  it("a body change sends base64 postData and strips a stale Content-Length with a warning", () => {
    const it0 = item();
    const text = raw(it0).replace("\r\n\r\nhello", "\r\nContent-Length: 5\r\n\r\nhello world");
    const r = ok(it0, text);
    expect(r.params).toEqual({ requestId: "f1", postData: b64("hello world") });
    expect(r.warnings).toEqual(["Content-Length removed: Chrome sets it from the body (11 bytes)"]);
  });

  it("a matching Content-Length is stripped silently", () => {
    const it0 = item();
    const text = raw(it0).replace("\r\n\r\nhello", "\r\nContent-Length: 2\r\n\r\nhi");
    const r = ok(it0, text);
    expect(r.params).toEqual({ requestId: "f1", postData: b64("hi") });
    expect(r.warnings).toEqual([]);
  });

  it("an emptied body sends empty postData", () => {
    const it0 = item();
    const r = ok(it0, raw(it0).replace(/hello$/, ""));
    expect(r.params).toEqual({ requestId: "f1", postData: "" });
  });

  it("a method change with no body sends empty postData", () => {
    const it0 = item({ method: "GET" });
    delete it0.request.body;
    const r = ok(it0, raw(it0).replace(/^GET/, "DELETE"));
    expect(r.params).toEqual({ requestId: "f1", method: "DELETE", postData: "" });
  });

  it("a method change keeps an unchanged body untouched", () => {
    const it0 = item();
    const r = ok(it0, raw(it0).replace(/^POST/, "PUT"));
    expect(r.params).toEqual({ requestId: "f1", method: "PUT" });
  });

  it("a path edit rewrites the url", () => {
    const it0 = item();
    const r = ok(it0, raw(it0).replace("/api?x=1", "/other"));
    expect(r.params).toEqual({ requestId: "f1", url: "https://example.com/other" });
  });

  it("a Host edit rewrites the url with a warning", () => {
    const it0 = item();
    const r = ok(it0, raw(it0).replace("Host: example.com", "Host: localhost:8080"));
    expect(r.params).toEqual({ requestId: "f1", url: "https://localhost:8080/api?x=1" });
    expect(r.warnings).toEqual(["Host changed: request URL rewritten"]);
  });

  it("keeps the original scheme for origin-form edits", () => {
    const it0 = item({ url: "http://localhost:3000/a" });
    const r = ok(it0, raw(it0).replace("/a", "/b"));
    expect(r.params.url).toBe("http://localhost:3000/b");
  });

  it("warns that Sec-Fetch-Site edits are ignored", () => {
    const it0 = item();
    const r = ok(it0, raw(it0).replace("Accept: */*", "Accept: */*\r\nSec-Fetch-Site: none"));
    expect(r.warnings).toEqual(["Sec-Fetch-Site edits are ignored by Chrome"]);
    expect(r.params.headers).toContainEqual({ name: "Sec-Fetch-Site", value: "none" });
  });

  it("does not replace a binary body shown as a placeholder", () => {
    const it0 = item({ body: { base64: bytesToBase64(new Uint8Array([0xff, 0x00, 0xfe])) } });
    const r = ok(it0, raw(it0).replace("Accept: */*", "Accept: text/html"));
    expect(r.params).not.toHaveProperty("postData");
    expect(r.edited).toBe(true);
  });

  it("does not replace an unavailable body", () => {
    const it0 = item({ body: { base64: "", unavailable: "not provided by Chrome" } });
    const r = ok(it0, raw(it0));
    expect(r.params).toEqual({ requestId: "f1" });
  });

  it("an emptied unavailable body is sent as empty", () => {
    const it0 = item({ body: { base64: "", unavailable: "not provided by Chrome" } });
    const r = ok(it0, raw(it0).replace(/\[body unavailable[^\]]*\]$/, ""));
    expect(r.params).toEqual({ requestId: "f1", postData: "" });
  });

  it("returns a parse error", () => {
    const r = buildContinue(item(), "garbage");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/line 1/);
  });
});
