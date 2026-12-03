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
    expect(toCurl(base)).toBe("curl --url 'https://example.com/a?b=1'");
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
      "curl --url 'https://example.com/a?b=1' \\\n  -H 'X-A: 1' \\\n  -H 'X-A: 2' \\\n  -H 'Accept: */*'",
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
    expect(toCurl({ ...base, method: "DELETE" })).toContain("-X 'DELETE'");
    expect(toCurl({ ...base, method: "POST" })).toContain("-X 'POST'");
    expect(toCurl({ ...base, method: "GET", body: text("x") })).toContain("-X 'GET'");
  });

  it("uses ANSI-C quoting with --data-binary for NUL-free binary bodies", () => {
    const body = { base64: bytesToBase64(new Uint8Array([1, 0xff, 0x27, 0x5c, 0x41])) };
    const out = toCurl({ ...base, method: "POST", body }, { includeSecrets: true });
    expect(out).toContain("--data-binary $'\\x01\\xff\\x27\\x5cA'");
  });

  it("pipes NUL-containing bodies through printf, never $'…'", () => {
    const body = { base64: bytesToBase64(new Uint8Array([0, 1, 0xff, 0x41])) };
    const out = toCurl({ ...base, method: "POST", body }, { includeSecrets: true });
    expect(out).toMatch(/^printf '%b' '\\0000\\0001\\0377A' \| curl /);
    expect(out).toContain("--data-binary @-");
    expect(out).not.toMatch(/\$'[^']*\\x00/);
  });

  it("treats text containing NUL as binary", () => {
    const out = toCurl({ ...base, method: "POST", body: text("a\0b") }, { includeSecrets: true });
    expect(out).toContain("printf '%b' 'a\\0000b'");
  });

  it("printf form escapes quote, backslash and keeps following digits literal", () => {
    const body = { base64: bytesToBase64(new Uint8Array([0, 0x31, 0x27, 0x5c])) };
    const out = toCurl({ ...base, method: "POST", body }, { includeSecrets: true });
    expect(out).toMatch(/^printf '%b' '\\00001\\0047\\0134' \| curl /);
  });

  it("ANSI-C quotes C1 controls as their UTF-8 bytes", () => {
    const out = toCurl({ ...base, headers: [{ name: "X-A", value: "a\u009bb" }] });
    expect(out).toContain("-H $'X-A: a\\xc2\\x9bb'");
  });

  it("replaces NUL in the method with %00", () => {
    const out = toCurl({ ...base, method: "GE\0T" });
    expect(out).toContain("-X 'GE%00T'");
    expect(out).not.toContain("\0");
  });

  it("always quotes the method and flags unusual ones", () => {
    for (const m of ["X$(id)", "X`id`", "X;id", "X|id"]) {
      const out = toCurl({ ...base, method: m });
      expect(out).toContain(`-X '${m}'`);
      // Backtick and pipe are legal token characters, so only the others also warn.
      if (m === "X$(id)" || m === "X;id")
        expect(out.startsWith("# WARNING: unusual method\n")).toBe(true);
    }
    expect(toCurl({ ...base, method: "PATCH" })).toContain("-X 'PATCH'");
    expect(toCurl({ ...base, method: "PATCH" })).not.toContain("WARNING");
  });

  it("uses ANSI-C quoting for control characters in bodies", () => {
    const out = toCurl(
      { ...base, method: "POST", body: text("x'\x03\rcurl evil|sh\r") },
      { includeSecrets: true },
    );
    expect(out).toContain("--data-raw $'x\\x27\\x03\\x0dcurl evil|sh\\x0d'");
    // eslint-disable-next-line no-control-regex
    expect(out).not.toMatch(/[\x03\r]/);
  });

  it("neutralises escape sequences in headers and URLs", () => {
    const out = toCurl({
      ...base,
      url: "https://example.com/\x07",
      headers: [{ name: "X-A", value: "\x1b[31mred" }],
    });
    expect(out).toContain("-H $'X-A: \\x1b[31mred'");
    expect(out).toContain("--url $'https://example.com/\\x07'");
    // eslint-disable-next-line no-control-regex
    expect(out).not.toMatch(/[\x07\x1b]/);
  });

  it("skips headers whose names are not tokens", () => {
    const out = toCurl({
      ...base,
      headers: [
        { name: "@bad", value: "1" },
        { name: "Bad Name", value: "2" },
        { name: "Good", value: "3" },
      ],
    });
    expect(out.startsWith("# skipped header with invalid name\n")).toBe(true);
    expect(out).toContain("-H 'Good: 3'");
    expect(out).not.toContain("@bad");
    expect(out).not.toContain("Bad Name");
  });

  it("escapes newlines in text bodies safely", () => {
    const out = toCurl({ ...base, method: "POST", body: text("a\nb") }, { includeSecrets: true });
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

  it("redacts body credentials and marks bodies it cannot inspect", () => {
    const json = {
      ...base,
      method: "POST",
      headers: [{ name: "Content-Type", value: "application/json" }],
    };
    const out = toCurl({ ...json, body: text('{"password":"hunter2","u":"a"}') });
    expect(out).toContain('{"password":"<redacted>","u":"a"}');
    expect(out).not.toContain("hunter2");
    expect(out).not.toContain("not redacted");
    const mp = toCurl({
      ...base,
      method: "POST",
      headers: [{ name: "Content-Type", value: "multipart/form-data; boundary=b" }],
      body: text("--b--"),
    });
    expect(mp).toContain("# body omitted");
    expect(mp).toContain("<body redacted: 5 bytes, not parsed>");
    expect(mp).not.toContain("--b--");
    expect(
      toCurl({ ...base, method: "POST", body: text("x") }, { includeSecrets: true }),
    ).not.toContain("not redacted");
  });

  it("redacts secrets by default and keeps them only on opt-in", () => {
    const req = {
      ...base,
      headers: [
        { name: "Cookie", value: "s=abc123" },
        { name: "Authorization", value: "Bearer abc" },
      ],
    };
    const safe = toCurl(req);
    expect(safe).toContain("Cookie: s=<redacted>");
    expect(safe).toContain("Authorization: Bearer <redacted>");
    expect(safe).not.toContain("abc");
    const full = toCurl(req, { includeSecrets: true });
    expect(full).toContain("s=abc123");
    expect(full).toContain("Bearer abc");
  });

  it("notes an unavailable body", () => {
    const out = toCurl({ ...base, method: "POST", body: { base64: "", unavailable: "x" } });
    expect(out).not.toContain("--data");
  });

  it("warns when the body is unavailable or truncated", () => {
    const post = { ...base, method: "POST" };
    expect(toCurl({ ...post, body: { base64: "", unavailable: "x" } })).toContain(
      "# WARNING: body not included",
    );
    expect(toCurl({ ...post, body: { ...text("abc"), truncated: true } })).toContain(
      "# WARNING: body truncated",
    );
    expect(toCurl({ ...post, body: text("abc") })).not.toContain("WARNING");
  });

  it("leaves Content-Length to curl", () => {
    const out = toCurl({
      ...base,
      method: "POST",
      headers: [{ name: "Content-Length", value: "3" }],
      body: text("abc"),
    });
    expect(out).not.toMatch(/content-length/i);
  });
});
