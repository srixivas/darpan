import { describe, expect, it } from "vitest";
import { isSummary } from "./dto-guard";

const base = {
  id: 1,
  requestId: "r",
  contextType: "page",
  resourceType: "Fetch",
  startedAt: 1,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  method: "GET",
  url: "https://example.com/",
};

describe("isSummary kind field", () => {
  it("accepts a kind summary and its absence", () => {
    expect(isSummary(base)).toBe(true);
    const kind = {
      req: "graphql",
      res: "json",
      gql: { op: "mutation", name: "Op", batch: 2, introspection: true },
      mismatch: { side: "response", declared: null, looks: "html" },
    };
    expect(isSummary({ ...base, kind })).toBe(true);
  });

  it("rejects unknown keys and malformed fields", () => {
    expect(isSummary({ ...base, kind: { req: "nope" } })).toBe(false);
    expect(isSummary({ ...base, kind: { req: "json", gql: { op: "delete" } } })).toBe(false);
    expect(isSummary({ ...base, kind: { req: "json", mismatch: { side: "x" } } })).toBe(false);
    expect(isSummary({ ...base, kind: "graphql" })).toBe(false);
  });
});
