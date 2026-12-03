import { describe, expect, it } from "vitest";
import { parseCookieHeader, parseSetCookieHeader } from "./cookie";

describe("parseCookieHeader", () => {
  it("parses multiple cookies and computes exact UTF-16 spans", () => {
    const raw = 'GET / HTTP/1.1\r\nCookie: sid=abc123; theme="dark;blue"; empty=\r\n\r\n';
    const prefix = "GET / HTTP/1.1\r\nCookie: ";
    const headerVal = 'sid=abc123; theme="dark;blue"; empty=';
    const cookies = parseCookieHeader(headerVal, prefix.length);

    expect(cookies).toHaveLength(3);
    const [c0, c1, c2] = cookies;
    expect(c0?.name).toBe("sid");
    expect(c0?.value).toBe("abc123");
    expect(c0?.span ? raw.slice(c0.span.start, c0.span.end) : undefined).toBe("abc123");

    expect(c1?.name).toBe("theme");
    expect(c1?.value).toBe("dark;blue");
    expect(c1?.span ? raw.slice(c1.span.start, c1.span.end) : undefined).toBe("dark;blue");

    expect(c2?.name).toBe("empty");
    expect(c2?.value).toBe("");
    expect(c2?.span ? raw.slice(c2.span.start, c2.span.end) : undefined).toBe("");
  });

  it("ignores empty or malformed cookie segments", () => {
    expect(parseCookieHeader("")).toEqual([]);
    expect(parseCookieHeader("   ; =noname; invalid; a=1 ")).toEqual([{ name: "a", value: "1" }]);
  });

  it("handles unclosed quotes by falling back to semicolon splitting, plus escaped quotes and mid-value quotes", () => {
    expect(parseCookieHeader('a="unclosed; b=2')).toEqual([
      { name: "a", value: '"unclosed' },
      { name: "b", value: "2" },
    ]);
    expect(parseCookieHeader('a="x\\"y;z"; b=2')).toEqual([
      { name: "a", value: 'x\\"y;z' },
      { name: "b", value: "2" },
    ]);
    expect(parseCookieHeader('a=foo"bar; b=2')).toEqual([
      { name: "a", value: 'foo"bar' },
      { name: "b", value: "2" },
    ]);
  });

  it("caps parsed cookies when maxCookies is provided", () => {
    const header = Array.from({ length: 50 }, (_, i) => `k${i}=v${i}`).join("; ");
    const cookies = parseCookieHeader(header, undefined, 3);
    expect(cookies).toEqual([
      { name: "k0", value: "v0" },
      { name: "k1", value: "v1" },
      { name: "k2", value: "v2" },
    ]);
    expect(parseCookieHeader(header, undefined, 0)).toEqual([]);
  });
});

describe("parseSetCookieHeader", () => {
  it("parses all 8 cookie attributes and computes exact value span", () => {
    const raw =
      "HTTP/1.1 200 OK\r\nSet-Cookie: session=xyz987; Domain=example.com; Path=/app; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Max-Age=3600; HttpOnly; Secure; SameSite=Lax; Partitioned\r\n\r\n";
    const prefix = "HTTP/1.1 200 OK\r\nSet-Cookie: ";
    const headerVal =
      "session=xyz987; Domain=example.com; Path=/app; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Max-Age=3600; HttpOnly; Secure; SameSite=Lax; Partitioned";

    const parsed = parseSetCookieHeader(headerVal, prefix.length);
    expect(parsed).not.toBeNull();
    expect(parsed?.name).toBe("session");
    expect(parsed?.value).toBe("xyz987");
    expect(parsed?.span ? raw.slice(parsed.span.start, parsed.span.end) : undefined).toBe("xyz987");
    expect(parsed?.attrs).toEqual({
      domain: "example.com",
      path: "/app",
      expires: "Wed, 21 Oct 2026 07:28:00 GMT",
      maxAge: "3600",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      partitioned: true,
    });
    expect(parsed?.details).toBe(
      "Domain=example.com; Path=/app; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Max-Age=3600; HttpOnly; Secure; SameSite=Lax; Partitioned",
    );
  });

  it("returns null for empty or malformed Set-Cookie values", () => {
    expect(parseSetCookieHeader("")).toBeNull();
    expect(parseSetCookieHeader("HttpOnly; Secure")).toBeNull();
    expect(parseSetCookieHeader("=value; Secure")).toBeNull();
  });

  it("falls back to semicolon splitting for unclosed quotes in Set-Cookie", () => {
    const parsed = parseSetCookieHeader('sid="abc; Path=/; HttpOnly');
    expect(parsed?.name).toBe("sid");
    expect(parsed?.value).toBe('"abc');
    expect(parsed?.attrs.path).toBe("/");
    expect(parsed?.attrs.httpOnly).toBe(true);
  });

  it("caps Set-Cookie attribute count at 64 and attribute value length at 512", () => {
    const manyAttrs = Array.from({ length: 80 }, (_, i) => `Custom${i}=v${i}`).join("; ");
    const longPath = "/" + "a".repeat(600);
    const parsed = parseSetCookieHeader(`sid=1; ${manyAttrs}; Path=${longPath}; HttpOnly`);
    expect(parsed?.attrs.httpOnly).toBeUndefined();

    const parsedLong = parseSetCookieHeader(`sid=1; Path=${longPath}`);
    expect(parsedLong?.attrs.path).toHaveLength(512);
  });
});
