import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Decode, utf8Encode } from "./bytes";
import {
  getHeader,
  getHeaders,
  parseRawRequest,
  removeHeader,
  serializeRequest,
  serializeResponse,
  setHeader,
  withContentLength,
} from "./raw";
import type { Body, HttpRequest } from "./types";

const text = (s: string): Body => ({ base64: bytesToBase64(utf8Encode(s)) });

const get: HttpRequest = {
  method: "GET",
  url: "https://example.com:8443/a/b?q=1",
  httpVersion: "HTTP/1.1",
  headers: [{ name: "Accept", value: "*/*" }],
};

describe("serializeRequest", () => {
  it("injects Host first and ends with a blank line for a bodiless GET", () => {
    expect(serializeRequest(get)).toBe(
      "GET /a/b?q=1 HTTP/1.1\r\nHost: example.com:8443\r\nAccept: */*\r\n\r\n",
    );
  });

  it("keeps an existing Host header in place", () => {
    const req = {
      ...get,
      headers: [
        { name: "Accept", value: "x" },
        { name: "host", value: "h" },
      ],
    };
    expect(serializeRequest(req)).toBe("GET /a/b?q=1 HTTP/1.1\r\nAccept: x\r\nhost: h\r\n\r\n");
  });

  it("appends a JSON body as text", () => {
    const req: HttpRequest = {
      ...get,
      method: "POST",
      url: "http://example.com/",
      body: text('{"a":1}'),
    };
    expect(serializeRequest(req)).toMatch(/^POST \/ HTTP\/1\.1\r\n.*\r\n\r\n\{"a":1\}$/s);
  });

  it("uses a placeholder for binary bodies", () => {
    const req = { ...get, body: { base64: bytesToBase64(new Uint8Array([0xff, 0xfe, 0, 1])) } };
    expect(serializeRequest(req).endsWith("\r\n\r\n[binary body: 4 bytes — view as hex]")).toBe(
      true,
    );
  });
});

describe("serializeResponse", () => {
  const res = { status: 200, statusText: "OK", httpVersion: "HTTP/1.1", headers: [] };

  it("writes status line and text body", () => {
    expect(
      serializeResponse({ ...res, headers: [{ name: "A", value: "b" }], body: text("hi") }),
    ).toBe("HTTP/1.1 200 OK\r\nA: b\r\n\r\nhi");
  });

  it("marks truncated bodies", () => {
    expect(serializeResponse({ ...res, body: { ...text("hi"), truncated: true } })).toBe(
      "HTTP/1.1 200 OK\r\n\r\nhi\r\n[body truncated]",
    );
  });

  it("marks unavailable bodies", () => {
    expect(serializeResponse({ ...res, body: { base64: "", unavailable: "evicted" } })).toBe(
      "HTTP/1.1 200 OK\r\n\r\n[body unavailable: evicted]",
    );
  });
});

describe("parseRawRequest", () => {
  const opts = { scheme: "https" } as const;

  it("parses CRLF input", () => {
    const r = parseRawRequest("GET /x?y=1 HTTP/1.1\r\nHost: example.com\r\nA: b\r\n\r\n", opts);
    expect(r).toEqual({
      ok: true,
      value: {
        method: "GET",
        url: "https://example.com/x?y=1",
        httpVersion: "HTTP/1.1",
        headers: [
          { name: "Host", value: "example.com" },
          { name: "A", value: "b" },
        ],
      },
    });
  });

  it("parses LF-only input and defaults the version", () => {
    const r = parseRawRequest("GET /x\nHost: example.com\n\n", { scheme: "http" });
    expect(r.ok && r.value.url).toBe("http://example.com/x");
    expect(r.ok && r.value.httpVersion).toBe("HTTP/1.1");
  });

  it("uses absolute-form targets as-is without needing Host", () => {
    const r = parseRawRequest("GET https://h.example/x HTTP/2\n\n", opts);
    expect(r.ok && r.value.url).toBe("https://h.example/x");
    expect(r.ok && r.value.httpVersion).toBe("HTTP/2");
  });

  it("rejects origin-form without Host", () => {
    const r = parseRawRequest("GET /x HTTP/1.1\r\nA: b\r\n\r\n", opts);
    expect(r.ok).toBe(false);
  });

  it("names the line of a malformed header", () => {
    const r = parseRawRequest("GET /x HTTP/1.1\r\nHost: a\r\nbroken\r\n\r\n", opts);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("line 3") });
  });

  it("rejects obsolete line folding", () => {
    const r = parseRawRequest("GET /x HTTP/1.1\r\nHost: a\r\n b\r\n\r\n", opts);
    expect(r.ok).toBe(false);
  });

  it("rejects a malformed request line", () => {
    expect(parseRawRequest("nonsense\r\n\r\n", opts).ok).toBe(false);
  });

  it("preserves duplicate headers in order and colons in values", () => {
    const r = parseRawRequest(
      "GET /x HTTP/1.1\r\nHost: a\r\nCookie: 1\r\nReferer: https://a/b\r\nCookie: 2\r\n\r\n",
      opts,
    );
    expect(r.ok && r.value.headers).toEqual([
      { name: "Host", value: "a" },
      { name: "Cookie", value: "1" },
      { name: "Referer", value: "https://a/b" },
      { name: "Cookie", value: "2" },
    ]);
  });

  it("keeps the body exactly, including blank lines and trailing newline", () => {
    const body = "a\n\nb\r\n\r\nc\n";
    const r = parseRawRequest(`POST /x HTTP/1.1\nHost: a\n\n${body}`, opts);
    expect(r.ok && r.value.body).toEqual(text(body));
  });

  it("round-trips unicode text bodies", () => {
    const req: HttpRequest = {
      method: "POST",
      url: "https://example.com/p?x=1",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Host", value: "example.com" },
        { name: "X-A", value: "1" },
      ],
      body: text("héllo 😀\n\nend"),
    };
    expect(parseRawRequest(serializeRequest(req), opts)).toEqual({ ok: true, value: req });
  });
});

describe("headers", () => {
  const headers = [
    { name: "Content-Type", value: "a" },
    { name: "X", value: "1" },
    { name: "content-type", value: "b" },
  ];

  it("getHeader is case-insensitive and returns the first match", () => {
    expect(getHeader(headers, "CONTENT-TYPE")).toBe("a");
    expect(getHeader(headers, "nope")).toBeUndefined();
  });

  it("getHeaders returns every case-insensitive match in order", () => {
    expect(getHeaders(headers, "CONTENT-TYPE")).toEqual(["a", "b"]);
    expect(getHeaders(headers, "nope")).toEqual([]);
  });

  it("setHeader replaces in place, keeps casing and drops later duplicates", () => {
    expect(setHeader(headers, "content-type", "z")).toEqual([
      { name: "Content-Type", value: "z" },
      { name: "X", value: "1" },
    ]);
    expect(headers).toHaveLength(3);
  });

  it("setHeader appends when absent", () => {
    expect(setHeader([], "A", "1")).toEqual([{ name: "A", value: "1" }]);
  });

  it("removeHeader removes all matches", () => {
    expect(removeHeader(headers, "Content-Type")).toEqual([{ name: "X", value: "1" }]);
  });
});

describe("withContentLength", () => {
  it("uses the byte length of multi-byte bodies", () => {
    const req = { ...get, method: "POST", body: text("é😀") };
    expect(getHeader(withContentLength(req).headers, "content-length")).toBe("6");
  });

  it("removes Content-Length for a bodiless GET", () => {
    const req = { ...get, headers: [{ name: "Content-Length", value: "9" }] };
    expect(withContentLength(req).headers).toEqual([]);
  });

  it("sets 0 for a bodiless POST", () => {
    expect(getHeader(withContentLength({ ...get, method: "POST" }).headers, "Content-Length")).toBe(
      "0",
    );
  });
});

describe("parseRawRequest hardening", () => {
  const parse = (raw: string) => parseRawRequest(raw, { scheme: "https" });

  it("rejects non-token header names with the line number", () => {
    const r = parse("GET / HTTP/1.1\r\nHost: example.com\r\nBad Name: x\r\n\r\n");
    expect(r).toEqual({ ok: false, error: expect.stringContaining("line 3") });
  });

  it("accepts token punctuation in header names", () => {
    expect(parse("GET / HTTP/1.1\r\nHost: example.com\r\nX-A_b.c~: x\r\n\r\n").ok).toBe(true);
  });

  it("tolerates trailing whitespace on the request line", () => {
    expect(parse("GET / HTTP/1.1  \r\nHost: example.com\r\n\r\n").ok).toBe(true);
  });

  it("keeps a leading BOM when decoding", () => {
    expect(utf8Decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("\ufeffa");
  });
});
