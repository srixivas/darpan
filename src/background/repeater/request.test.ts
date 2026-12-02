import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode } from "../../shared/http";
import {
  appendMarker,
  buildRepeaterRequest,
  diffWireHeaders,
  extractMarker,
  stripMarker,
} from "./request";

describe("stripMarker", () => {
  const S = "ab12";
  it.each([
    ["https://e.com/x?__darpan=ab12.t", "https://e.com/x"],
    ["https://e.com/x?a=1&__darpan=ab12.t", "https://e.com/x?a=1"],
    ["https://e.com/x?__darpan=ab12.t&b=2", "https://e.com/x?b=2"],
    ["https://e.com/x?a&__darpan=ab12.t&b", "https://e.com/x?a&b"],
  ])("removes the marker from %s", (input, out) => {
    expect(stripMarker(input, S)).toBe(out);
  });
  it("leaves a page's own __darpan param alone", () => {
    expect(stripMarker("https://e.com/x?__darpan=1", S)).toBe("https://e.com/x?__darpan=1");
    expect(stripMarker("https://e.com/x?__darpan=1", null)).toBe("https://e.com/x?__darpan=1");
  });
  it("hides anything marker-shaped while the secret is not loaded", () => {
    const secret = "0123456789abcdef0123456789abcdef";
    expect(stripMarker(`https://e.com/x?a=1&__darpan=${secret}.tok`, null)).toBe(
      "https://e.com/x?a=1",
    );
  });
});

describe("appendMarker / extractMarker", () => {
  it("appends __darpan to a URL without query params", () => {
    expect(appendMarker("https://example.com/api", "tok1")).toEqual({
      cleanUrl: "https://example.com/api",
      markedUrl: "https://example.com/api?__darpan=tok1",
    });
  });

  it("appends __darpan without re-encoding existing query params", () => {
    expect(appendMarker("https://example.com/search?q=a%20b&empty", "tok2")).toEqual({
      cleanUrl: "https://example.com/search?q=a%20b&empty",
      markedUrl: "https://example.com/search?q=a%20b&empty&__darpan=tok2",
    });
  });

  it("handles trailing ? or & and strips fragments", () => {
    expect(appendMarker("https://example.com/p?#sec", "t1")).toEqual({
      cleanUrl: "https://example.com/p?",
      markedUrl: "https://example.com/p?__darpan=t1",
    });
    expect(appendMarker("https://example.com/p?a=1&", "t2")).toEqual({
      cleanUrl: "https://example.com/p?a=1&",
      markedUrl: "https://example.com/p?a=1&__darpan=t2",
    });
  });

  it("extracts only tokens present in the active set", () => {
    const active = new Set(["mine"]);
    expect(extractMarker("https://example.com/?__darpan=old&__darpan=mine", active)).toBe("mine");
    expect(extractMarker("https://example.com/?__darpan=other", active)).toBeNull();
    expect(extractMarker("not a url", active)).toBeNull();
  });
});

describe("buildRepeaterRequest", () => {
  it("parses origin-form requests using the provided scheme and strips Host silently when matching", () => {
    const res = buildRepeaterRequest(
      "GET /echo?x=1 HTTP/1.1\r\nHost: localhost:3000\r\nX-Test: 1\r\n\r\n",
      "http",
    );
    expect(res).toEqual({
      ok: true,
      method: "GET",
      url: "http://localhost:3000/echo?x=1",
      safeHeaders: [{ name: "X-Test", value: "1" }],
      postData: "",
      warnings: [],
    });
  });

  it("strips mismatched Host on absolute-form requests with a warning", () => {
    const res = buildRepeaterRequest(
      "GET https://target.example/api HTTP/1.1\r\nHost: spoofed.example\r\nAccept: */*\r\n\r\n",
      "https",
    );
    expect(res).toEqual({
      ok: true,
      method: "GET",
      url: "https://target.example/api",
      safeHeaders: [{ name: "Accept", value: "*/*" }],
      postData: "",
      warnings: ["Host header ignored: Chrome derives it from the URL"],
    });
  });

  it("strips stale Content-Length with a warning and encodes non-empty body as base64", () => {
    const res = buildRepeaterRequest(
      "POST /submit HTTP/1.1\r\nHost: example.com\r\nContent-Length: 99\r\n\r\nhello",
      "https",
    );
    expect(res).toEqual({
      ok: true,
      method: "POST",
      url: "https://example.com/submit",
      safeHeaders: [],
      postData: bytesToBase64(utf8Encode("hello")),
      warnings: ["Content-Length removed: Chrome sets it from the body (5 bytes)"],
    });
  });

  it("strips matching Content-Length silently", () => {
    const res = buildRepeaterRequest(
      "POST /submit HTTP/1.1\r\nHost: example.com\r\nContent-Length: 5\r\n\r\nhello",
      "https",
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.warnings).toEqual([]);
  });

  it("rejects malformed requests and unsupported schemes", () => {
    expect(buildRepeaterRequest("", "https").ok).toBe(false);
    expect(buildRepeaterRequest("GET /no-host HTTP/1.1\r\n\r\n", "https").ok).toBe(false);
    expect(buildRepeaterRequest("GET ftp://example.com/x HTTP/1.1\r\n\r\n", "https")).toEqual({
      ok: false,
      error: 'line 1: unsupported request target "ftp://example.com/x"',
    });
  });
});

describe("diffWireHeaders", () => {
  it("returns no warnings when sent headers match wire headers (ignoring Host, CL, and pseudo-headers)", () => {
    const warnings = diffWireHeaders(
      [
        { name: "Accept", value: "*/*" },
        { name: "X-Tag", value: "a" },
        { name: "X-Tag", value: "b" },
      ],
      {
        ":authority": "example.com",
        host: "example.com",
        "content-length": "0",
        accept: "*/*",
        "x-tag": "a\nb",
      },
    );
    expect(warnings).toEqual([]);
  });

  it("warns on overridden, dropped, and Chrome-added headers", () => {
    const warnings = diffWireHeaders(
      [
        { name: "Sec-Fetch-Site", value: "none" },
        { name: "X-Dropped", value: "1" },
      ],
      {
        host: "example.com",
        "sec-fetch-site": "same-origin",
        cookie: "sid=1",
        "accept-encoding": "gzip",
      },
    );
    expect(warnings).toEqual([
      'Header "Sec-Fetch-Site" was overridden on the wire (sent "none", wire "same-origin")',
      'Header "X-Dropped" was not sent on the wire',
      "Chrome added headers on the wire: cookie, accept-encoding",
    ]);
  });
});
