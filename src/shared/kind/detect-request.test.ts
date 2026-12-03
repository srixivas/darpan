import { describe, expect, it, vi } from "vitest";
import { detectRequestKind, KIND_KEYS } from "./index";

const json = { "Content-Type": "application/json" };
const post = (
  body: string,
  headers: Record<string, string> = json,
  url = "https://example.com/graphql",
) => detectRequestKind({ method: "POST", url, headers, body });

describe("detectRequestKind graphql", () => {
  it("detects Apollo query with operation name", () => {
    const body = JSON.stringify({
      operationName: "GetUser",
      variables: { id: "1" },
      query: "query GetUser($id: ID!) { user(id: $id) { id name } }",
    });
    expect(post(body)).toMatchObject({
      kind: "graphql",
      graphql: {
        operationType: "query",
        operationName: "GetUser",
        batched: false,
        persisted: false,
      },
    });
  });

  it("detects Relay mutation with fragments first", () => {
    const query =
      "fragment F on Todo { id }\nmutation AddTodoMutation($input: AddTodoInput!) { addTodo(input: $input) { ...F } }";
    const r = post(JSON.stringify({ query, variables: {} }));
    expect(r.graphql).toMatchObject({
      operationType: "mutation",
      operationName: "AddTodoMutation",
    });
  });

  it("detects persisted query without text", () => {
    const body = JSON.stringify({
      operationName: "Feed",
      extensions: { persistedQuery: { version: 1, sha256Hash: "abc123" } },
    });
    expect(post(body).graphql).toMatchObject({
      operationType: "unknown",
      operationName: "Feed",
      batched: false,
      persisted: true,
    });
  });

  it("detects batched queries", () => {
    const body = JSON.stringify([{ query: "query A { a }" }, { query: "mutation B { b }" }]);
    expect(post(body).graphql).toMatchObject({
      batched: true,
      batchSize: 2,
      operationCount: 2,
      operationType: "mutation",
      operationTypes: ["query", "mutation"],
      operationName: "B",
    });
  });

  it("treats anonymous shorthand as query without name", () => {
    const g = post(JSON.stringify({ query: "{ viewer { id } }" })).graphql;
    expect(g?.operationType).toBe("query");
    expect(g?.operationName).toBeUndefined();
  });

  it("skips a comment before mutation", () => {
    const g = post(
      JSON.stringify({ query: "# query Fake {x}\n  # more\nmutation Real { r }" }),
    ).graphql;
    expect(g).toMatchObject({ operationType: "mutation", operationName: "Real" });
  });

  it("ignores the word mutation inside strings and block strings", () => {
    const q =
      'query Q { search(term: "mutation { x }") { id } note(text: """mutation Z { z }""") }';
    const g = post(JSON.stringify({ query: q })).graphql;
    expect(g).toMatchObject({ operationType: "query", operationName: "Q" });
  });

  it("does not flag a search API with a query string field", () => {
    expect(
      post(JSON.stringify({ query: "hello world" }), json, "https://example.com/search").kind,
    ).toBe("json");
  });

  it("detects GET ?query=", () => {
    const url =
      "https://example.com/graphql?query=" +
      encodeURIComponent("subscription S { s }") +
      "&operationName=S";
    const r = detectRequestKind({ method: "GET", url });
    expect(r.graphql).toMatchObject({ operationType: "subscription", operationName: "S" });
  });

  it("detects GET persisted query via extensions", () => {
    const ext = encodeURIComponent(JSON.stringify({ persistedQuery: { sha256Hash: "ff" } }));
    const r = detectRequestKind({ method: "GET", url: `https://example.com/g?extensions=${ext}` });
    expect(r.graphql).toMatchObject({ persisted: true, operationType: "unknown" });
  });

  it("detects application/graphql raw documents", () => {
    const r = detectRequestKind({
      method: "POST",
      headers: [{ name: "content-type", value: "application/graphql; charset=utf-8" }],
      body: "mutation M { m }",
    });
    expect(r.graphql).toMatchObject({ operationType: "mutation", operationName: "M" });
  });

  it("does not parse JSON beyond the inspection cap", () => {
    const big = JSON.stringify({ pad: "x".repeat(70_000), query: "query Big { a }" });
    const spy = vi.spyOn(JSON, "parse");
    expect(post(big).kind).toBe("json");
    for (const call of spy.mock.calls) expect(String(call[0]).length).toBeLessThanOrEqual(65_536);
    spy.mockRestore();
  });
});

describe("detectRequestKind other API styles", () => {
  it("json-rpc single and batch", () => {
    const one = post(
      JSON.stringify({ jsonrpc: "2.0", method: "eth_call", id: 1 }),
      json,
      "https://example.com/rpc",
    );
    expect(one.kind).toBe("json-rpc");
    const batch = post(
      JSON.stringify([
        { jsonrpc: "2.0", method: "a", id: 1 },
        { jsonrpc: "2.0", method: "b" },
      ]),
      json,
      "https://example.com/rpc",
    );
    expect(batch.kind).toBe("json-rpc");
    expect(post(JSON.stringify({ jsonrpc: "1.0", method: "a" })).kind).toBe("json");
  });

  const env11 =
    '<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body/></soap:Envelope>';
  const env12 =
    '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body/></s:Envelope>';

  it("soap 1.1 via SOAPAction header", () => {
    const r = post(
      env11,
      { "Content-Type": "text/xml", SOAPAction: '"urn:Do"' },
      "https://example.com/ws",
    );
    expect(r.kind).toBe("soap");
  });
  it("soap 1.1 via envelope only", () => {
    expect(post(env11, { "Content-Type": "text/xml; charset=utf-8" }).kind).toBe("soap");
  });
  it("soap 1.2", () => {
    expect(post(env12, { "Content-Type": 'application/soap+xml; action="x"' }).kind).toBe("soap");
    expect(post(env12, { "Content-Type": "application/xml" }).kind).toBe("soap");
  });
  it("plain xml is xml", () => {
    expect(post("<a><Envelope/></a>", { "Content-Type": "application/xml" }).kind).toBe("xml");
  });

  it("grpc-web", () => {
    const body = new Uint8Array([0, 0, 0, 0, 5, 1, 2, 3, 4, 5]);
    expect(
      post(body as unknown as string, { "Content-Type": "application/grpc-web+proto" }).kind,
    ).toBe("grpc-web");
    expect(post("", { "Content-Type": "application/grpc-web-text" }).kind).toBe("grpc-web");
  });

  it("websocket upgrade", () => {
    const r = detectRequestKind({
      method: "GET",
      url: "wss://example.com/ws",
      headers: { Upgrade: "WebSocket", Connection: "Upgrade" },
    });
    expect(r.kind).toBe("websocket-upgrade");
  });

  it("form, multipart, json, text, none", () => {
    expect(post("a=1&b=2", { "Content-Type": "application/x-www-form-urlencoded" }).kind).toBe(
      "form",
    );
    const mp =
      '--B\r\nContent-Disposition: form-data; name="f"; filename="a.txt"\r\n\r\nhi\r\n--B--';
    expect(post(mp, { "Content-Type": "multipart/form-data; boundary=B" }).kind).toBe("multipart");
    expect(post('{"a":1}').kind).toBe("json");
    expect(post("hello", { "Content-Type": "text/plain" }).kind).toBe("text");
    expect(detectRequestKind({ method: "GET", url: "https://example.com/" }).kind).toBe("none");
  });

  it("binary body", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    const r = detectRequestKind({
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: png,
    });
    expect(r.kind).toBe("binary");
    const nul = detectRequestKind({ method: "POST", body: new Uint8Array([1, 2, 0, 3]) });
    expect(nul.kind).toBe("binary");
  });
});

describe("detectRequestKind robustness", () => {
  it("handles empty and malformed bodies", () => {
    expect(post("").kind).toBe("json");
    expect(post("{not json").kind).toBe("json");
    expect(post('{"query": "query A {', json).kind).toBe("json");
  });
  it("handles truncated GraphQL document text", () => {
    const g = post(JSON.stringify({ query: "query T { a { b" })).graphql;
    expect(g).toMatchObject({ operationType: "query", operationName: "T" });
  });
  it("survives hostile input", () => {
    const hostile = [
      "\u0000".repeat(1000),
      "{".repeat(100_000),
      '"'.repeat(100_000),
      "[".repeat(100_000),
      "query ".repeat(50_000),
      "#".repeat(100_000),
    ];
    for (const h of hostile) {
      expect(() => post(h)).not.toThrow();
      expect(() => post(JSON.stringify({ query: h }))).not.toThrow();
      expect(() =>
        detectRequestKind({ headers: { "content-type": h }, url: h, body: h }),
      ).not.toThrow();
    }
    expect(() => detectRequestKind({ headers: null as never, body: 5 as never })).not.toThrow();
  });
  it("handles 10 MB input without parsing past the cap", () => {
    const body = JSON.stringify({ pad: "x".repeat(10 * 1024 * 1024), query: "query Huge { a }" });
    const spy = vi.spyOn(JSON, "parse");
    expect(post(body).kind).toBe("json");
    for (const call of spy.mock.calls) expect(String(call[0]).length).toBeLessThanOrEqual(65_536);
    spy.mockRestore();
    const bytes = new Uint8Array(10 * 1024 * 1024).fill(97);
    expect(detectRequestKind({ method: "POST", body: bytes }).kind).toBe("text");
  });
  it("never returns body values beyond labels", () => {
    const r = post(
      JSON.stringify({ query: "query Q { secretField }", variables: { token: "s3cr3t" } }),
    );
    expect(JSON.stringify(r)).not.toContain("s3cr3t");
    expect(JSON.stringify(r)).not.toContain("secretField");
  });
  it("kind is always in KIND_KEYS", () => {
    const samples = [
      post('{"query":"{ a }"}'),
      post("a=1", { "Content-Type": "application/x-www-form-urlencoded" }),
      post(""),
      detectRequestKind({}),
      detectRequestKind({ body: new Uint8Array([0, 1]) }),
      detectRequestKind({ headers: { "content-type": "weird/thing" }, body: "x" }),
      detectRequestKind({ headers: { "content-type": "image/png" }, body: "x" }),
    ];
    for (const s of samples) expect(KIND_KEYS).toContain(s.kind);
  });
});

describe("review fixes", () => {
  it("reports the most dangerous type of a batch", () => {
    const body = JSON.stringify([{ query: "query A { a }" }, { query: "subscription S { s }" }]);
    expect(post(body).graphql).toMatchObject({ operationType: "subscription" });
    const mixed = JSON.stringify([{ query: "mutation M { m }" }, { query: "query Q { q }" }]);
    expect(post(mixed).graphql).toMatchObject({ operationType: "mutation", operationName: "M" });
  });

  it("detects GraphQL in bodies past the cap from the prefix", () => {
    const body = `{"operationName":"Big","query":"mutation Big { a }","variables":{"p":"${"x".repeat(80_000)}"}}`;
    expect(post(body).graphql).toMatchObject({ operationType: "mutation", operationName: "Big" });
    const unterminated = `{"query":"query T { a ${"b ".repeat(5000)}`;
    expect(post(unterminated + "x".repeat(70_000)).graphql).toMatchObject({
      operationType: "query",
    });
    expect(post(`{"q":"${"x".repeat(80_000)}"}`).kind).toBe("json");
  });

  it("clamps and cleans operation names", () => {
    const name = "A\u0007" + "n".repeat(60_000);
    const g = post(JSON.stringify({ operationName: name, query: "query { a }" })).graphql;
    expect(g?.operationName?.length).toBe(128);
    expect(g?.operationName).not.toContain("\u0007");
  });

  it("requires a selection set unless persisted", () => {
    for (const q of ["query shoes", "mutation", "hello", "query Foo($a: Int)"]) {
      expect(post(JSON.stringify({ query: q })).kind).toBe("json");
    }
    expect(
      post(JSON.stringify({ query: "query @live { a }" })).graphql?.operationName,
    ).toBeUndefined();
  });

  it("flags introspection and batch size", () => {
    const g = post(JSON.stringify({ query: "query { __schema { types { name } } }" })).graphql;
    expect(g).toMatchObject({ introspection: true, batchSize: 1 });
    expect(
      post(JSON.stringify({ query: "query { a { __typename } }" })).graphql?.introspection,
    ).toBe(false);
  });

  it("detects form-encoded GraphQL", () => {
    const body = "operationName=Del&query=" + encodeURIComponent("mutation Del { del }");
    const r = post(body, { "Content-Type": "application/x-www-form-urlencoded" });
    expect(r).toMatchObject({
      kind: "graphql",
      graphql: { operationType: "mutation", operationName: "Del" },
    });
    expect(post("query=shoes", { "Content-Type": "application/x-www-form-urlencoded" }).kind).toBe(
      "form",
    );
  });

  it("detects persisted-id transports", () => {
    expect(post(JSON.stringify({ documentId: "abc", variables: {} })).graphql?.persisted).toBe(
      true,
    );
    expect(post(JSON.stringify({ id: "abc", variables: {} })).graphql?.persisted).toBe(true);
    expect(
      post(JSON.stringify({ id: "abc", variables: {} }), json, "https://example.com/api").kind,
    ).toBe("json");
  });

  it("maps ndjson", () => {
    expect(post('{"a":1}\n{"a":2}', { "Content-Type": "application/x-ndjson" }).kind).toBe(
      "ndjson",
    );
  });

  it("strips a BOM before parsing", () => {
    expect(post("\ufeff" + JSON.stringify({ query: "{ a }" })).kind).toBe("graphql");
  });

  it("scanner terminates on worst cases under the cap", () => {
    const cases = [
      "[".repeat(60_000),
      '"{'.repeat(30_000),
      '"""' + "a".repeat(60_000),
      "{".repeat(60_000),
    ];
    for (const q of cases) {
      expect(() => post(JSON.stringify({ query: q }))).not.toThrow();
      expect(() => post(q)).not.toThrow();
    }
  });
});

describe("scaling", () => {
  it("cost grows roughly linearly between n and 4n", () => {
    const run = (n: number): number => {
      const body = JSON.stringify({ query: "query Q { a }", pad: "x".repeat(n) });
      const start = Date.now();
      for (let i = 0; i < 200; i++) post(body);
      return Date.now() - start;
    };
    run(10_000);
    const small = Math.max(run(15_000), 1);
    const big = run(60_000);
    expect(big).toBeLessThan(small * 40 + 500);
  });
  it("10k detections finish in a loose smoke bound", () => {
    const body = JSON.stringify({ operationName: "A", query: "query A { a { b c } }" });
    const start = Date.now();
    for (let i = 0; i < 10_000; i++) post(body);
    expect(Date.now() - start).toBeLessThan(10_000);
  });
});
