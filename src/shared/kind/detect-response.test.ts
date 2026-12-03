import { describe, expect, it } from "vitest";
import { detectResponseKind, KIND_KEYS } from "./index";

const res = (ct: string | undefined, body?: string | Uint8Array, url?: string) =>
  detectResponseKind({ url, headers: ct ? { "Content-Type": ct } : {}, body });

describe("detectResponseKind api styles", () => {
  it("graphql data", () => {
    const r = res(
      "application/json",
      '{"data":{"user":{"id":"1"}},"extensions":{}}',
      "https://example.com/graphql",
    );
    expect(r).toMatchObject({ kind: "graphql", graphql: { hasErrors: false } });
  });
  it("graphql errors flag", () => {
    const r = res("application/json", '{"errors":[{"message":"nope","path":["a"]}],"data":null}');
    expect(r).toMatchObject({ kind: "graphql", graphql: { hasErrors: true } });
  });
  it("plain {data} json is not graphql without hints", () => {
    expect(res("application/json", '{"data":{"a":1}}', "https://example.com/api").kind).toBe(
      "json",
    );
    expect(res("application/json", '{"data":[1,2]}', "https://example.com/graphql").kind).toBe(
      "json",
    );
  });
  it("json-rpc response and batch", () => {
    expect(res("application/json", '{"jsonrpc":"2.0","result":1,"id":1}').kind).toBe("json-rpc");
    expect(res("application/json", '[{"jsonrpc":"2.0","error":{"code":-1},"id":1}]').kind).toBe(
      "json-rpc",
    );
  });
  it("soap 1.1 and 1.2", () => {
    const e11 = '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"/>';
    const e12 = '<env:Envelope xmlns:env="http://www.w3.org/2003/05/soap-envelope"/>';
    expect(res("text/xml", e11).kind).toBe("soap");
    expect(res("application/soap+xml", e12).kind).toBe("soap");
  });
  it("grpc-web and sse", () => {
    expect(res("application/grpc-web+proto", new Uint8Array([0, 0, 0, 0, 0])).kind).toBe(
      "grpc-web",
    );
    expect(res("text/event-stream; charset=utf-8", "data: hi\n\n").kind).toBe("sse");
  });
});

describe("detectResponseKind mime families", () => {
  const cases: [string, string][] = [
    ["text/html; charset=utf-8", "html"],
    ["application/javascript", "js"],
    ["text/javascript", "js"],
    ["text/css", "css"],
    ["application/json", "json"],
    ["application/vnd.api+json", "json"],
    ["application/xml", "xml"],
    ["image/svg+xml", "image"],
    ["image/png", "image"],
    ["font/woff2", "font"],
    ["application/font-woff", "font"],
    ["video/mp4", "media"],
    ["audio/mpeg", "media"],
    ["application/wasm", "wasm"],
    ["application/pdf", "pdf"],
    ["text/plain", "text"],
    ["application/octet-stream", "binary"],
    ["application/x-weird", "other"],
  ];
  it.each(cases)("%s -> %s", (ct, kind) => {
    expect(res(ct, "x").kind).toBe(kind);
  });
  it("no content-type and empty body is none", () => {
    expect(res(undefined).kind).toBe("none");
  });
  it("empty body keeps declared family", () => {
    expect(res("text/html", "").kind).toBe("html");
  });
});

describe("mismatch", () => {
  it("JSON served as text/html", () => {
    expect(res("text/html", '{"a":1}')).toMatchObject({
      kind: "html",
      sniffed: "json",
      mismatch: true,
    });
  });
  it("HTML in a JSON response", () => {
    expect(res("application/json", "<!DOCTYPE html><html></html>")).toMatchObject({
      sniffed: "html",
      mismatch: true,
    });
  });
  it("HTML in a JS response", () => {
    expect(res("application/javascript", "\n  <html><body>").mismatch).toBe(true);
  });
  it("missing content-type with sniffable body", () => {
    expect(res(undefined, '{"a":1}')).toMatchObject({
      kind: "json",
      declared: null,
      sniffed: "json",
      mismatch: true,
    });
    expect(res(undefined, new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])).kind).toBe("pdf");
  });
  it("image bytes labelled text", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(res("text/plain", png)).toMatchObject({ sniffed: "image", mismatch: true });
  });
  it("is conservative on plausible cases", () => {
    expect(res("application/json", '{"a":1}').mismatch).toBe(false);
    expect(res("text/plain", '{"a":1}').mismatch).toBe(false);
    expect(res("application/javascript", '{"a":1}').mismatch).toBe(false);
    expect(res("application/octet-stream", '{"a":1}').mismatch).toBe(false);
    expect(res("text/html", "plain words").mismatch).toBe(false);
    expect(res("application/javascript", 'var a = {"x":1};').mismatch).toBe(false);
    expect(res("application/json", "").mismatch).toBe(false);
    expect(res("text/plain", "{ not json }").sniffed).toBeNull();
  });
});

describe("robustness", () => {
  it("handles malformed and truncated bodies", () => {
    expect(res("application/json", '{"data":{"a":').kind).toBe("json");
    expect(res("application/json", "").kind).toBe("json");
  });
  it("handles binary garbage", () => {
    const b = new Uint8Array(2000).map((_, i) => (i * 37) & 0xff);
    expect(() => res("application/json", b)).not.toThrow();
    expect(res(undefined, new Uint8Array([1, 0, 2])).kind).toBe("binary");
  });
  it("handles 10 MB input without parsing it", () => {
    const body = '{"data":{"a":"' + "x".repeat(10 * 1024 * 1024) + '"}}';
    const t = Date.now();
    const r = res("application/json", body, "https://example.com/graphql");
    expect(Date.now() - t).toBeLessThan(200);
    expect(r.kind).toBe("json");
    expect(r.sniffed).toBe("json");
  });
  it("never throws on hostile input", () => {
    for (const h of ["[".repeat(200_000), "\u0000".repeat(5000), "<".repeat(100_000)]) {
      expect(() => res("application/json", h)).not.toThrow();
      expect(() => res(h, h, h)).not.toThrow();
    }
    expect(() => detectResponseKind({ headers: [null] as never })).not.toThrow();
  });
  it("kind is always in KIND_KEYS", () => {
    const cts = [
      undefined,
      "text/html",
      "application/json",
      "image/png",
      "foo/bar",
      "text/event-stream",
      "",
    ];
    for (const ct of cts) {
      for (const body of [undefined, "", "x", '{"data":{}}', new Uint8Array([0, 1, 2])]) {
        expect(KIND_KEYS).toContain(res(ct, body).kind);
      }
    }
  });
  it("benchmarks 10k detections under a second", () => {
    const body = '{"data":{"user":{"id":"1","name":"a"}},"errors":[{"message":"x"}]}';
    const t = Date.now();
    for (let i = 0; i < 10_000; i++) res("application/json", body, "https://example.com/graphql");
    expect(Date.now() - t).toBeLessThan(1000);
  });
});
