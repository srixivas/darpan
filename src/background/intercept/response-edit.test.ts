import { describe, expect, it } from "vitest";
import { bytesToBase64, serializeResponse, utf8Encode, type HttpResponse } from "../../shared/http";
import { buildResponseRelease } from "./response-edit";
import type { PausedItem } from "./types";

const b64 = (s: string): string => bytesToBase64(utf8Encode(s));

function item(response: Partial<HttpResponse> = {}, redirect = false): PausedItem {
  const it: PausedItem = {
    id: "root:f1:response",
    stage: "response",
    fetchRequestId: "f1",
    target: { tabId: 1 },
    resourceType: "Fetch",
    pausedAt: 0,
    request: { method: "GET", url: "https://example.com/", httpVersion: "HTTP/1.1", headers: [] },
    response: {
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Content-Type", value: "application/json" },
        { name: "Content-Encoding", value: "gzip" },
        { name: "Content-Length", value: "30" },
      ],
      body: { base64: b64('{"a":1}') },
      ...response,
    },
  };
  if (redirect) it.redirect = true;
  return it;
}

const raw = (it: PausedItem): string => serializeResponse(it.response as HttpResponse);

function ok(it: PausedItem, text: string) {
  const r = buildResponseRelease(it, text);
  if (!r.ok) throw new Error(r.error);
  return r;
}

describe("buildResponseRelease", () => {
  it("an unchanged response continues unmodified", () => {
    const it0 = item();
    expect(ok(it0, raw(it0))).toEqual({ ok: true, send: null, edited: false, warnings: [] });
  });

  it("a JSON body edit fulfils with base64, no Content-Encoding and the real Content-Length", () => {
    const it0 = item();
    const r = ok(it0, raw(it0).replace('{"a":1}', '{"a":2,"b":true}'));
    expect(r.edited).toBe(true);
    expect(r.send).toEqual({
      method: "Fetch.fulfillRequest",
      params: {
        requestId: "f1",
        responseCode: 200,
        responsePhrase: "OK",
        responseHeaders: [
          { name: "Content-Type", value: "application/json" },
          { name: "Content-Length", value: "16" },
        ],
        body: b64('{"a":2,"b":true}'),
      },
    });
  });

  it("a status-only edit fulfils with the original decoded body", () => {
    const it0 = item();
    const r = ok(it0, raw(it0).replace("200 OK", "500 Oops"));
    expect(r.send?.method).toBe("Fetch.fulfillRequest");
    expect(r.send?.params).toMatchObject({
      responseCode: 500,
      responsePhrase: "Oops",
      body: b64('{"a":1}'),
    });
  });

  it("adds Content-Length when missing and omits an empty reason", () => {
    const it0 = item({ headers: [] });
    const r = ok(it0, raw(it0).replace("200 OK", "201"));
    expect(r.send?.params).toEqual({
      requestId: "f1",
      responseCode: 201,
      responseHeaders: [{ name: "Content-Length", value: "7" }],
      body: b64('{"a":1}'),
    });
  });

  it("an edit while the body is unavailable keeps the original body via continueResponse", () => {
    const it0 = item({ body: { base64: "", unavailable: "loading" } });
    const r = ok(
      it0,
      raw(it0).replace("Content-Type: application/json", "Content-Type: text/plain"),
    );
    expect(r.send).toEqual({
      method: "Fetch.continueResponse",
      params: {
        requestId: "f1",
        responseCode: 200,
        responsePhrase: "OK",
        responseHeaders: [
          { name: "Content-Type", value: "text/plain" },
          { name: "Content-Encoding", value: "gzip" },
          { name: "Content-Length", value: "30" },
        ],
      },
    });
  });

  it("keeps a binary body when its placeholder is left alone", () => {
    const bin = bytesToBase64(new Uint8Array([0xff, 0, 0xfe]));
    const it0 = item({ body: { base64: bin } });
    const r = ok(it0, raw(it0).replace("200 OK", "203 OK"));
    expect(r.send?.params).toMatchObject({ body: bin });
  });

  it("rejects a text edit of a binary body", () => {
    const it0 = item({ body: { base64: bytesToBase64(new Uint8Array([0xff, 0, 0xfe])) } });
    const r = buildResponseRelease(it0, raw(it0).replace(/\[binary body[^\]]*\]/, "text"));
    expect(r).toEqual({
      ok: false,
      error: "Binary bodies can't be edited as text: leave the [binary body] placeholder unchanged",
    });
  });

  it("rejects edits that keep a redirect status, including Location", () => {
    const it0 = item(
      { status: 302, statusText: "Found", headers: [{ name: "Location", value: "/a" }] },
      true,
    );
    delete it0.response?.body;
    const r = buildResponseRelease(it0, raw(it0).replace("/a", "/b"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Chrome follows the original redirect/);
  });

  it("allows replacing a redirect with a non-3xx response", () => {
    const it0 = item(
      { status: 302, statusText: "Found", headers: [{ name: "Location", value: "/a" }] },
      true,
    );
    delete it0.response?.body;
    const r = ok(it0, "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nreplaced");
    expect(r.send?.params).toMatchObject({ responseCode: 200, body: b64("replaced") });
  });

  it("always sends a phrase for a status Chrome has no phrase for", () => {
    const it0 = item();
    const r = ok(it0, raw(it0).replace("200 OK", "299"));
    expect(r.send?.params).toMatchObject({ responseCode: 299, responsePhrase: "Unknown" });
    const unknownBody = item({ body: { base64: "", unavailable: "loading" } });
    const c = ok(unknownBody, raw(unknownBody).replace("200 OK", "599"));
    expect(c.send).toMatchObject({
      method: "Fetch.continueResponse",
      params: { responseCode: 599, responsePhrase: "Unknown" },
    });
  });

  it("a status edited to 3xx is fulfilled with a body so Chrome follows it", () => {
    const it0 = item({ body: { base64: "", unavailable: "loading" } });
    const r = ok(it0, raw(it0).replace("200 OK", "302 Found\r\nLocation: /next"));
    expect(r.send?.method).toBe("Fetch.fulfillRequest");
    expect(r.send?.params).toMatchObject({ responseCode: 302, body: "" });
  });

  it("strips Transfer-Encoding on fulfil", () => {
    const it0 = item({ headers: [{ name: "Transfer-Encoding", value: "chunked" }] });
    const r = ok(it0, raw(it0).replace('{"a":1}', "x"));
    expect(r.send?.params).toMatchObject({
      responseHeaders: [{ name: "Content-Length", value: "1" }],
    });
  });

  it("sends typed Set-Cookie lines as separate entries on fulfil", () => {
    const it0 = item({ headers: [] });
    const r = ok(it0, raw(it0).replace("200 OK", "200 OK\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2"));
    expect(r.send?.params).toMatchObject({
      responseHeaders: [
        { name: "Set-Cookie", value: "a=1" },
        { name: "Set-Cookie", value: "b=2" },
        { name: "Content-Length", value: "7" },
      ],
    });
  });

  it("warns that Set-Cookie is ignored when the response is continued", () => {
    const it0 = item({ body: { base64: "", unavailable: "loading" } });
    const r = ok(it0, raw(it0).replace("200 OK", "200 OK\r\nSet-Cookie: a=1"));
    expect(r.send?.method).toBe("Fetch.continueResponse");
    expect(r.warnings).toEqual([
      "Set-Cookie edits are ignored: the body could not be loaded, so the response is continued, not replaced",
    ]);
  });

  it("a response that must be terminated is fulfilled even without a known body", () => {
    const it0 = item({ body: { base64: "", unavailable: "body read timed out" } });
    const r = buildResponseRelease(it0, raw(it0).replace("200 OK", "500 X"), { terminate: true });
    expect(r).toMatchObject({
      ok: true,
      send: { method: "Fetch.fulfillRequest", params: { responseCode: 500, body: "" } },
      warnings: ["The original body could not be read; the response is sent with an empty body"],
    });
  });

  it("allows emptying a binary body", () => {
    const it0 = item({ body: { base64: bytesToBase64(new Uint8Array([0xff, 0, 0xfe])) } });
    const r = ok(it0, raw(it0).replace(/\[binary body[^\]]*\]/, ""));
    expect(r.send?.params).toMatchObject({ body: "" });
  });

  it("trailing whitespace in original header values is not an edit", () => {
    const it0 = item({ headers: [{ name: "X-A", value: " v " }] });
    expect(ok(it0, raw(it0)).edited).toBe(false);
  });

  it("returns parse errors", () => {
    const r = buildResponseRelease(item(), "nope");
    expect(r.ok).toBe(false);
  });
});
