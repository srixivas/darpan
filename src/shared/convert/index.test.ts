import { describe, expect, it } from "vitest";
import {
  base64Decode,
  base64Encode,
  htmlDecode,
  htmlEncode,
  hexDecode,
  hexEncode,
  jwtDecode,
  urlDecode,
  urlEncode,
} from "./index";

describe("inline converters", () => {
  it("handles base64 utf8, url safe input, empty, invalid and binary", () => {
    expect(base64Encode("🙂")).toEqual({ ok: true, value: "8J+Zgg==" });
    expect(base64Decode("8J-Zgg")).toEqual({ ok: true, value: "🙂" });
    expect(base64Decode("")).toEqual({ ok: true, value: "" });
    expect(base64Decode("!!").ok).toBe(false);
    expect(base64Decode("YQ=").ok).toBe(false);
    expect(base64Decode("/w==")).toEqual({
      ok: true,
      value: "binary (1 bytes)\nff",
      binary: true,
    });
    expect(base64Decode("YWJj\r\nZGVm\n")).toEqual({ ok: true, value: "abcdef" });
    expect(base64Decode("77u/aGVsbG8=")).toEqual({ ok: true, value: "\ufeffhello" });
  });
  it("does not collapse repeated URL encoding and supports form spaces", () => {
    expect(urlEncode("a% b", "component")).toEqual({ ok: true, value: "a%25%20b" });
    expect(urlDecode("a+b", "form")).toEqual({ ok: true, value: "a b" });
    expect(urlDecode("%ZZ", "component").ok).toBe(false);
    expect(urlEncode("", "component")).toEqual({ ok: true, value: "" });
    expect(urlDecode("", "component")).toEqual({ ok: true, value: "" });
    expect(urlEncode("🙂", "component")).toEqual({ ok: true, value: "%F0%9F%99%82" });
    expect(urlDecode("%F0%9F%99%82", "component")).toEqual({ ok: true, value: "🙂" });
    expect(urlDecode("a%2520b", "component")).toEqual({ ok: true, value: "a%20b" });
  });
  it("converts hex and HTML entities", () => {
    expect(hexEncode("🙂")).toEqual({ ok: true, value: "f09f9982" });
    expect(hexDecode("f09f9982")).toEqual({ ok: true, value: "🙂" });
    expect(hexDecode("")).toEqual({ ok: true, value: "" });
    expect(hexDecode("61 62\n63")).toEqual({ ok: true, value: "abc" });
    expect(hexDecode("efbbbf68656c6c6f")).toEqual({ ok: true, value: "\ufeffhello" });
    expect(hexDecode("abc").ok).toBe(false);
    expect(hexDecode("ff")).toEqual({ ok: true, value: "binary (1 bytes)\nff", binary: true });
    expect(hexDecode("0g").ok).toBe(false);
    expect(htmlEncode("<&🙂")).toEqual({ ok: true, value: "&lt;&amp;&#x1f642;" });
    expect(htmlDecode("&lt;&amp;&#x1f642;&copy;")).toEqual({ ok: true, value: "<&🙂©" });
    expect(htmlDecode("&eacute;&trade;&hellip;&lsquo;&rdquo;&nbsp;")).toEqual({
      ok: true,
      value: "é™…‘”\u00a0",
    });
    expect(htmlDecode("&toString;&AMP;&#x110000;&#0;")).toEqual({
      ok: true,
      value: "&toString;&&#x110000;&#0;",
    });
    expect(htmlDecode("&amp;lt;")).toEqual({ ok: true, value: "&lt;" });
  });
  it("formats JWT timestamps and handles malformed tokens", () => {
    const payloadResult = base64Encode(
      JSON.stringify({ exp: 0, iat: 1, nbf: 2, name: "🙂" }),
      true,
    );
    if (!payloadResult.ok) throw new Error(payloadResult.error);
    const payload = payloadResult.value;
    const result = jwtDecode(`e30.${payload}.sig`);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toContain("1970-01-01T00:00:00.000Z");
      expect(result.value).toContain("Signature not verified");
      expect(result.value).toContain('"exp": 0');
    }
    const bearer = jwtDecode(`Bearer e30.${payload}.sig`);
    expect(bearer.ok).toBe(true);

    const hugePayload = base64Encode(JSON.stringify({ exp: 1e20 }), true);
    if (!hugePayload.ok) throw new Error(hugePayload.error);
    const hugeResult = jwtDecode(`e30.${hugePayload.value}.sig`);
    expect(hugeResult.ok).toBe(true);
    if (hugeResult.ok) expect(hugeResult.value).toContain("100000000000000000000");

    const nonObjectPayload = base64Encode("[]", true);
    if (!nonObjectPayload.ok) throw new Error(nonObjectPayload.error);
    expect(jwtDecode(`e30.${nonObjectPayload.value}.sig`).ok).toBe(false);
    expect(jwtDecode("bad").ok).toBe(false);
  });
  it("rejects input over 4 MB", () => {
    const big = "a".repeat(4 * 1024 * 1024 + 1);
    for (const fn of [base64Encode, base64Decode, urlEncode, hexDecode, htmlDecode, jwtDecode])
      expect(fn(big)).toEqual({ ok: false, error: "input too large" });
  });
  it("handles large input", () => {
    const value = "🙂abc".repeat(100_000);
    const encoded = base64Encode(value);
    expect(encoded.ok).toBe(true);
    if (encoded.ok) expect(base64Decode(encoded.value)).toEqual({ ok: true, value });
  });
});
