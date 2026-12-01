import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode } from "../http/bytes";
import type { HttpRequest } from "../http/types";
import { toCurl } from "./to-curl";

const text = (s: string) => ({ base64: bytesToBase64(utf8Encode(s)) });
const base: HttpRequest = {
  method: "GET",
  url: "https://example.com/a?b=1",
  httpVersion: "HTTP/1.1",
  headers: [],
};

describe("toCurl", () => {
  it("renders a bare GET", () => {
    expect(toCurl(base)).toBe("curl 'https://example.com/a?b=1'");
  });

  it("keeps header order and duplicates, one -H each", () => {
    const out = toCurl({
      ...base,
      headers: [
        { name: "X-A", value: "1" },
        { name: "X-A", value: "2" },
        { name: "Accept", value: "*/*" },
      ],
    });
    expect(out).toBe(
      "curl 'https://example.com/a?b=1' \\\n  -H 'X-A: 1' \\\n  -H 'X-A: 2' \\\n  -H 'Accept: */*'",
    );
  });

  it("escapes single quotes", () => {
    const out = toCurl({ ...base, headers: [{ name: "X", value: "it's" }] });
    expect(out).toContain("-H 'X: it'\\''s'");
  });

  it("omits -X for POST with body, uses --data-raw", () => {
    const out = toCurl({ ...base, method: "POST", body: text('{"a":"é"}') });
    expect(out).toContain('--data-raw \'{"a":"é"}\'');
    expect(out).not.toContain("-X");
  });

  it("adds -X when the method is not implied", () => {
    expect(toCurl({ ...base, method: "DELETE" })).toContain("-X DELETE");
    expect(toCurl({ ...base, method: "POST" })).toContain("-X POST");
    expect(toCurl({ ...base, method: "GET", body: text("x") })).toContain("-X GET");
  });

  it("uses ANSI-C quoting with --data-binary for binary bodies", () => {
    const body = { base64: bytesToBase64(new Uint8Array([0, 1, 0xff, 0x27, 0x5c, 0x41])) };
    const out = toCurl({ ...base, method: "POST", body });
    expect(out).toContain("--data-binary $'\\x00\\x01\\xff\\x27\\x5cA'");
  });

  it("escapes newlines in text bodies safely", () => {
    const out = toCurl({ ...base, method: "POST", body: text("a\nb") });
    expect(out).toContain("--data-raw 'a\nb'");
  });

  it("adds --compressed when Accept-Encoding is present", () => {
    const out = toCurl({ ...base, headers: [{ name: "accept-encoding", value: "gzip" }] });
    expect(out).toContain("--compressed");
  });

  it("drops pseudo-headers", () => {
    const out = toCurl({ ...base, headers: [{ name: ":authority", value: "example.com" }] });
    expect(out).not.toContain(":authority");
  });

  it("can drop cookies", () => {
    const h = [{ name: "Cookie", value: "s=1" }];
    expect(toCurl({ ...base, headers: h })).toContain("Cookie");
    expect(toCurl({ ...base, headers: h }, { includeCookies: false })).not.toContain("Cookie");
  });

  it("notes an unavailable body", () => {
    const out = toCurl({ ...base, method: "POST", body: { base64: "", unavailable: "x" } });
    expect(out).not.toContain("--data");
  });
});
