import { describe, expect, it } from "vitest";
import { utf8Encode, bytesToBase64 } from "../http";
import type { Body, Header } from "../http";
import { kindLabel, summarizeKinds } from "./summary";

const body = (text: string): Body => ({ base64: bytesToBase64(utf8Encode(text)) });
const ct = (v: string): Header[] => [{ name: "Content-Type", value: v }];
const gql = (q: string): string => JSON.stringify({ query: q, operationName: "Op" });

const post = (text: string, type = "application/json") => ({
  method: "POST",
  url: "https://example.com/graphql",
  headers: ct(type),
  body: body(text),
});
const ok = (text: string, type = "application/json") => ({
  headers: ct(type),
  body: body(text),
});

describe("summarizeKinds", () => {
  it("summarizes a GraphQL mutation without keeping any body value", () => {
    const s = summarizeKinds(
      post(gql("mutation Op { deleteUser(id: 7) { id } }")),
      ok('{"data":{"deleteUser":{"id":"7"}}}'),
    );
    expect(s.req).toBe("graphql");
    expect(s.res).toBe("graphql");
    expect(s.gql).toEqual({ op: "mutation", name: "Op" });
    expect(JSON.stringify(s)).not.toContain("deleteUser");
  });

  it("flags introspection, persisted queries and batches", () => {
    expect(summarizeKinds(post(gql("{ __schema { types { name } } }"))).gql?.introspection).toBe(
      true,
    );
    const batch = summarizeKinds(post(`[${gql("{ a }")},${gql("{ b }")}]`));
    expect(batch.gql?.batch).toBe(2);
    const persisted = summarizeKinds(
      post(JSON.stringify({ extensions: { persistedQuery: { sha256Hash: "ab" } } })),
    );
    expect(persisted.gql?.persisted).toBe(true);
  });

  it("caps the operation name", () => {
    const long = "A".repeat(500);
    const s = summarizeKinds(post(gql(`query ${long} { a }`)));
    expect((s.gql?.name ?? "").length).toBeLessThanOrEqual(128);
  });

  it("reports a response mismatch with the declared type and what it looks like", () => {
    const s = summarizeKinds(
      { method: "GET", url: "https://example.com/a", headers: [] },
      ok('{"a":1}', "text/html"),
    );
    expect(s.req).toBe("none");
    expect(s.res).toBe("html");
    expect(s.mismatch).toEqual({ side: "response", declared: "text/html", looks: "json" });
  });

  it("reports a request mismatch", () => {
    const s = summarizeKinds(post("<html><body>x</body></html>", "application/json"));
    expect(s.mismatch).toEqual({
      side: "request",
      declared: "application/json",
      looks: "html",
    });
  });

  it("handles missing, unavailable and binary bodies", () => {
    const s = summarizeKinds(
      { method: "GET", url: "https://example.com/", headers: [] },
      { headers: ct("image/png"), body: { base64: "", unavailable: "gone" } },
    );
    expect(s).toEqual({ req: "none", res: "image" });
    expect(summarizeKinds({ method: "GET", url: "https://example.com/", headers: [] })).toEqual({
      req: "none",
    });
  });

  it("only inspects the first 64 KB of a huge body", () => {
    const huge = `{"query":"query Big { a }","pad":"${"x".repeat(5 * 1024 * 1024)}"}`;
    const s = summarizeKinds(post(huge));
    expect(s.req).toBe("graphql");
  });

  it("never throws on a malformed base64 body", () => {
    const s = summarizeKinds({
      method: "POST",
      url: "https://example.com/",
      headers: ct("application/json"),
      body: { base64: "!!!not base64!!!" },
    });
    expect(s.req).toBeDefined();
  });
});

describe("kindLabel", () => {
  it("prefers a remarkable request kind, with the GraphQL operation", () => {
    expect(kindLabel({ req: "graphql", res: "json", gql: { op: "mutation" } })).toEqual({
      key: "graphql",
      text: "GraphQL·mutation",
      tone: "gql-mutation",
    });
    expect(kindLabel({ req: "graphql", gql: { op: "query", introspection: true } })).toEqual({
      key: "graphql",
      text: "GraphQL·introspection",
      tone: "gql-introspection",
    });
    expect(kindLabel({ req: "graphql", gql: { op: "query" } }).text).toBe("GraphQL·query");
    expect(kindLabel({ req: "form", res: "html" }).text).toBe("form");
  });

  it("falls back to the response family for an unremarkable request", () => {
    expect(kindLabel({ req: "none", res: "json" })).toEqual({
      key: "json",
      text: "json",
      tone: "json",
    });
    expect(kindLabel({ req: "none" }).text).toBe("none");
  });
});
