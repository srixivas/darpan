import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "./bytes";
import { serializeResponse } from "./raw";
import { parseRawResponse } from "./raw-response";
import type { HttpResponse } from "./types";

const b64 = (s: string): string => bytesToBase64(utf8Encode(s));

describe("parseRawResponse", () => {
  it("accepts spaces but not tabs in the reason, and caps the body size", () => {
    expect(parseRawResponse("HTTP/1.1 299 a b").ok).toBe(true);
    expect(parseRawResponse("HTTP/1.1 299 a\tb").ok).toBe(false);
    const r = parseRawResponse("HTTP/1.1 200 OK\r\n\r\n12345", { maxBodyBytes: 4 });
    expect(r).toEqual({ ok: false, error: "body too large (5 bytes, limit 4)" });
    expect(parseRawResponse("HTTP/1.1 200 OK\r\n\r\n1234", { maxBodyBytes: 4 }).ok).toBe(true);
  });

  it("round-trips a serialized text response", () => {
    const res: HttpResponse = {
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Content-Type", value: "application/json" },
        { name: "X-A", value: "1" },
      ],
      body: { base64: b64('{"a":1}\r\n\r\nmore') },
    };
    const parsed = parseRawResponse(serializeResponse(res));
    expect(parsed).toEqual({ ok: true, value: res });
  });

  it("accepts LF line endings, a missing reason and no body", () => {
    expect(parseRawResponse("HTTP/2 204\nX-A: b\n")).toEqual({
      ok: true,
      value: {
        status: 204,
        statusText: "",
        httpVersion: "HTTP/2",
        headers: [{ name: "X-A", value: "b" }],
      },
    });
  });

  it("keeps multi-word reasons and unicode bodies exactly", () => {
    const r = parseRawResponse("HTTP/1.1 404 Not Found Here\r\n\r\nhéllo ✓");
    expect(r.ok && r.value.statusText).toBe("Not Found Here");
    expect(r.ok && utf8Decode(base64ToBytes(r.value.body?.base64 ?? ""))).toBe("héllo ✓");
  });

  it.each([
    ["garbage", /line 1: malformed status line/],
    ["HTTP/1.1 20 OK", /line 1: malformed status line/],
    ["HTTP/1.1 999x OK", /line 1: malformed status line/],
    ["HTTP/1.1 200 OK\r\nBad Name: x", /line 2: invalid header name/],
    ["HTTP/1.1 200 OK\r\nnocolon", /line 2: malformed header/],
    ["", /line 1: malformed status line/],
    ["HTTP/1.1 600 Nope", /line 1: status must be 100-599/],
    ["HTTP/1.1 099 Low", /line 1: malformed status line/],
    ["HTTP/1.1 200 caf\u00e9", /line 1: the reason phrase may only contain visible ASCII/],
    ["HTTP/1.1 200 a\u0001b", /line 1: the reason phrase may only contain visible ASCII/],
  ])("rejects %j", (raw, error) => {
    const r = parseRawResponse(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(error);
  });
});
