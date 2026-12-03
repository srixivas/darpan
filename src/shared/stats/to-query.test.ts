import { describe, expect, it } from "vitest";
import { compile, type FilterEntry } from "../filter/query";
import { queryFor, type Facet } from "./to-query";

const row = (over: Partial<FilterEntry>): FilterEntry => ({
  method: "GET",
  url: "https://example.com/a",
  status: 200,
  mimeType: "application/json",
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  resourceType: "Fetch",
  ...over,
});

const select = (f: Facet, e: FilterEntry): boolean => {
  const q = queryFor(f) as string;
  const r = compile(q);
  expect(r.ok).toBe(true);
  return r.ok && r.matches(e);
};

describe("queryFor", () => {
  it("builds queries the filter grammar accepts and that select the segment", () => {
    expect(select({ kind: "class", value: "4xx" }, row({ status: 429 }))).toBe(true);
    expect(select({ kind: "class", value: "4xx" }, row({ status: 200 }))).toBe(false);
    expect(select({ kind: "code", value: "429" }, row({ status: 429 }))).toBe(true);
    expect(select({ kind: "code", value: "429" }, row({ status: 404 }))).toBe(false);
    expect(select({ kind: "method", value: "POST" }, row({ method: "POST" }))).toBe(true);
    expect(select({ kind: "mime", value: "application/json" }, row({}))).toBe(true);
    expect(select({ kind: "mime", value: "text/html" }, row({}))).toBe(false);
    expect(select({ kind: "class", value: "failed" }, row({ state: "failed" }))).toBe(true);
  });

  it("matches a host with and without a port", () => {
    const f: Facet = { kind: "host", value: "localhost:8080" };
    expect(select(f, row({ url: "http://localhost:8080/x" }))).toBe(true);
    expect(select(f, row({ url: "http://localhost:9090/x" }))).toBe(false);
    expect(select({ kind: "host", value: "example.com" }, row({}))).toBe(true);
  });

  it("quotes values with spaces or quotes", () => {
    expect(queryFor({ kind: "mime", value: 'a b"c' })).toBe('mime:"a b\\"c"');
    const r = compile(queryFor({ kind: "mime", value: "x y" }) as string);
    expect(r.ok).toBe(true);
  });

  it("has no query for pending rows, empty values or non-numeric codes", () => {
    expect(queryFor({ kind: "class", value: "other" })).toBeNull();
    expect(queryFor({ kind: "host", value: "" })).toBeNull();
    expect(queryFor({ kind: "code", value: "abc" })).toBeNull();
  });
});

describe("auth cells", () => {
  const auth = (state: "authn" | "unauthn") => ({ state, signals: [] });
  it("builds queries that select the cell", () => {
    expect(queryFor({ kind: "auth", authn: false, column: "2xx" })).toBe("auth:no status:2xx");
    expect(queryFor({ kind: "auth", authn: true, column: "401" })).toBe("auth:yes status:401");
    expect(queryFor({ kind: "auth", authn: true, column: "failed" })).toBe("auth:yes is:failed");
  });

  it("selects only the matching rows", () => {
    const f: Facet = { kind: "auth", authn: false, column: "403" };
    expect(select(f, row({ status: 403, auth: auth("unauthn") }))).toBe(true);
    expect(select(f, row({ status: 403, auth: auth("authn") }))).toBe(false);
    expect(select(f, row({ status: 401, auth: auth("unauthn") }))).toBe(false);
  });
});
