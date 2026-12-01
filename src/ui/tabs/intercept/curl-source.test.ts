import { describe, expect, it } from "vitest";
import { utf8Decode, base64ToBytes } from "../../../shared/http";
import { curlRequestFromRaw } from "./curl-source";

const head = "POST /u HTTP/1.1\r\nHost: example.com\r\n\r\n";

describe("curlRequestFromRaw", () => {
  it("keeps a real body", () => {
    const r = curlRequestFromRaw(`${head}a=1`, "https");
    expect(r.ok && utf8Decode(base64ToBytes(r.request.body?.base64 ?? ""))).toBe("a=1");
    expect(r.ok && r.note).toBeUndefined();
  });
  it.each([
    "[binary body: 12 bytes — view as hex]",
    "[body unavailable: too large]",
    "[body unavailable: truncated]\r\n[body truncated]",
  ])("leaves out a placeholder body: %s", (placeholder) => {
    const r = curlRequestFromRaw(`${head}${placeholder}`, "https");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.request.body).toBeUndefined();
      expect(r.note).toMatch(/body not included/);
    }
  });
  it("reports a malformed message", () => {
    expect(curlRequestFromRaw("nonsense", "https").ok).toBe(false);
  });
});
