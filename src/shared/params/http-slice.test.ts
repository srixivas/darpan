import { describe, expect, it } from "vitest";
import {
  parseHeaderParams,
  rawSpanToLfSpan,
  sliceRawHttp,
  spliceRawBody,
  spliceRawHeaders,
} from "./http-slice";

describe("http-slice", () => {
  it("handles bare CR in start line and headers without leaking CR into target or values", () => {
    const bareStart = "GET /search?q=1\rHost: example.com\r\n\r\n";
    const sliced = sliceRawHttp(bareStart);
    expect(sliced.kind).toBe("request");
    expect(sliced.target).toBe("/search?q=1");
    expect(sliced.targetOffset).toBe(4);
    expect(sliced.headers).toEqual([{ name: "Host", value: "example.com" }]);

    const bareHeader = "GET /?a=1 HTTP/1.1\r\nHost: a\rX-Second: b\r\n\r\n";
    expect(sliceRawHttp(bareHeader).headers).toEqual([
      { name: "Host", value: "a" },
      { name: "X-Second", value: "b" },
    ]);
  });

  it("maps CRLF raw spans to CodeMirror LF-normalized offsets accurately", () => {
    const raw = "POST /api HTTP/1.1\r\nHost: example.com\r\n\r\na=1\r\nb=2\r\nc=3";
    const bodyOffset = raw.indexOf("a=1");
    const multiSpan = { start: bodyOffset, end: raw.length };
    const lfSpan = rawSpanToLfSpan(raw, multiSpan);
    const lfDoc = raw.replace(/\r\n/g, "\n");
    expect(lfDoc.slice(lfSpan.start, lfSpan.end)).toBe("a=1\nb=2\nc=3");

    const singleSpan = { start: raw.indexOf("b=2"), end: raw.indexOf("b=2") + 3 };
    const lfSingle = rawSpanToLfSpan(raw, singleSpan);
    expect(lfDoc.slice(lfSingle.start, lfSingle.end)).toBe("b=2");
  });

  it("splices headers and body while preserving start line and separator verbatim", () => {
    const raw = 'POST /graphql HTTP/1.1\r\nHost: example.com\r\n\r\n{"query":"{ok}"}';
    const withAuth = spliceRawHeaders(raw, (headers) => [
      ...headers,
      { name: "Authorization", value: "Bearer tok" },
    ]);
    expect(withAuth).toBe(
      'POST /graphql HTTP/1.1\r\nHost: example.com\r\nAuthorization: Bearer tok\r\n\r\n{"query":"{ok}"}',
    );

    expect(spliceRawBody("GET / HTTP/1.1\nHost: x", "a=1")).toBe("GET / HTTP/1.1\nHost: x\n\na=1");
  });

  it("parses Content-Type / Content-Disposition parameters with quotes and semicolons", () => {
    const parsed = parseHeaderParams(
      'Multipart/Form-Data; boundary="a;b\\"c"; charset=utf-8; BOUNDARY=ignored',
    );
    expect(parsed.mediaType).toBe("multipart/form-data");
    expect(parsed.params.get("boundary")).toBe('a;b"c');
    expect(parsed.params.get("charset")).toBe("utf-8");
  });
});
