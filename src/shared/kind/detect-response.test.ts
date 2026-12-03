import { describe, expect, it, vi } from "vitest";
import { expectNearLinear } from "../../../test/support/scaling";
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
  it("handles 10 MB input without parsing past the cap", () => {
    const body = '{"data":{"a":"' + "x".repeat(10 * 1024 * 1024) + '"}}';
    const spy = vi.spyOn(JSON, "parse");
    const r = res("application/json", body, "https://example.com/graphql");
    for (const call of spy.mock.calls) expect(String(call[0]).length).toBeLessThanOrEqual(65_536);
    spy.mockRestore();
    expect(r).toMatchObject({ kind: "graphql", sniffed: "json" });
    expect(r.graphql?.hasErrors).toBeUndefined();
    expect(res("application/json", body, "https://example.com/api").kind).toBe("json");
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
  it("detection cost grows linearly with the number of calls", () => {
    const body = '{"data":{"user":{"id":"1","name":"a"}},"errors":[{"message":"x"}]}';
    expectNearLinear((n) => {
      for (let i = 0; i < n; i++) res("application/json", body, "https://example.com/graphql");
    }, 2500);
  });
});

describe("review fixes", () => {
  it("real SVG with an xml prolog is not a mismatch", () => {
    const svg = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>';
    expect(res("image/svg+xml", svg)).toMatchObject({
      kind: "image",
      sniffed: "xml",
      mismatch: false,
    });
    expect(res("application/atom+xml", svg).mismatch).toBe(false);
    expect(res("application/json", svg).mismatch).toBe(true);
  });
  it("batched graphql responses OR the error flags", () => {
    const body = '[{"data":{"a":1}},{"errors":[{"message":"x"}],"data":null}]';
    expect(res("application/json", body, "https://example.com/graphql").graphql).toEqual({
      hasErrors: true,
      batched: true,
      batchSize: 2,
    });
    expect(res("application/json", '[{"data":{"a":1}}]', "https://example.com/api").kind).toBe(
      "json",
    );
  });
  it("ndjson and BOM strings", () => {
    expect(res("application/x-ndjson", '{"a":1}\n').kind).toBe("ndjson");
    const bom = "\ufeff" + '{"data":{},"errors":[{"message":"x"}]}';
    expect(res("application/json", bom).kind).toBe("graphql");
  });
  it("large error responses report errors from the prefix", () => {
    const body = `{"errors":[{"message":"x"}],"data":{"p":"${"x".repeat(80_000)}"}}`;
    expect(res("application/json", body, "https://example.com/graphql").graphql?.hasErrors).toBe(
      true,
    );
  });
});
