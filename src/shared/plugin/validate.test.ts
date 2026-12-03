import { describe, expect, it } from "vitest";
import { MAX_PLUGIN_BODY_BYTES, validatePluginResult } from "./validate";

describe("validatePluginResult", () => {
  it("accepts null and undefined as no-op", () => {
    expect(validatePluginResult(null)).toEqual({ ok: true, value: null });
    expect(validatePluginResult(undefined)).toEqual({ ok: true, value: null });
  });

  it("accepts valid partial and full edits", () => {
    const valid = {
      method: "POST",
      url: "https://example.com/api?v=2",
      headers: [
        { name: "X-Custom", value: "abc-123" },
        { name: "Content-Type", value: "application/json" },
      ],
      bodyBase64: btoa('{"ok":true}'),
    };
    expect(validatePluginResult(valid)).toEqual({ ok: true, value: valid });
    expect(validatePluginResult({ bodyBase64: "" })).toEqual({
      ok: true,
      value: { bodyBase64: "" },
    });
    expect(validatePluginResult({})).toEqual({ ok: true, value: {} });
  });

  it("rejects non-objects, arrays, and unexpected properties", () => {
    for (const bad of ["str", 42, true, [], ["a"]]) {
      expect(validatePluginResult(bad).ok).toBe(false);
    }
    expect(validatePluginResult({ extra: 1 })).toEqual({
      ok: false,
      error: 'unexpected property "extra"',
    });
  });

  it("rejects invalid method and url", () => {
    expect(validatePluginResult({ method: "" }).ok).toBe(false);
    expect(validatePluginResult({ method: "GET\r\n" }).ok).toBe(false);
    expect(validatePluginResult({ method: "GET POST" }).ok).toBe(false);
    expect(validatePluginResult({ method: 123 }).ok).toBe(false);

    expect(validatePluginResult({ url: "" }).ok).toBe(false);
    expect(validatePluginResult({ url: "not a url" }).ok).toBe(false);
    expect(validatePluginResult({ url: "javascript:alert(1)" }).ok).toBe(false);
    expect(validatePluginResult({ url: "file:///etc/passwd" }).ok).toBe(false);
    expect(validatePluginResult({ url: 123 }).ok).toBe(false);
  });

  it("rejects malformed headers and bad header names or values", () => {
    expect(validatePluginResult({ headers: "bad" }).ok).toBe(false);
    expect(validatePluginResult({ headers: [null] }).ok).toBe(false);
    expect(validatePluginResult({ headers: [{ name: "", value: "x" }] }).ok).toBe(false);
    expect(validatePluginResult({ headers: [{ name: "Bad Name", value: "x" }] }).ok).toBe(false);
    expect(validatePluginResult({ headers: [{ name: "Bad:Name", value: "x" }] }).ok).toBe(false);
    expect(validatePluginResult({ headers: [{ name: "X-A\r\n", value: "x" }] }).ok).toBe(false);
    expect(validatePluginResult({ headers: [{ name: "X-A", value: "bad\r\nvalue" }] }).ok).toBe(
      false,
    );
    expect(validatePluginResult({ headers: [{ name: "X-A", value: "bad\0value" }] }).ok).toBe(
      false,
    );
    expect(validatePluginResult({ headers: [{ name: "X-A", value: 1 }] }).ok).toBe(false);
  });

  it("rejects invalid base64 bodies", () => {
    expect(validatePluginResult({ bodyBase64: 123 }).ok).toBe(false);
    expect(validatePluginResult({ bodyBase64: "not!base64!" }).ok).toBe(false);
    expect(validatePluginResult({ bodyBase64: "abc" }).ok).toBe(false);
    expect(validatePluginResult({ bodyBase64: "a=== " }).ok).toBe(false);
  });

  it("rejects oversized bodies without decoding huge strings", () => {
    const tooLargeChars = Math.ceil((MAX_PLUGIN_BODY_BYTES + 3) / 3) * 4;
    const huge = "A".repeat(tooLargeChars);
    const res = validatePluginResult({ bodyBase64: huge });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("exceeds");
  });
});
