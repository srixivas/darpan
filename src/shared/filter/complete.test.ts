import { describe, expect, it } from "vitest";
import { applySuggestion, suggest, tokenAt } from "./complete";

describe("tokenAt", () => {
  it("finds the word around the caret", () => {
    expect(tokenAt("method:POST ho", 14)).toEqual({ start: 12, end: 14, text: "ho" });
    expect(tokenAt("method:POST ho", 3)).toEqual({ start: 0, end: 11, text: "method:POST" });
  });

  it("is empty between words and keeps a leading minus out of the text", () => {
    expect(tokenAt("a  b", 2)).toEqual({ start: 2, end: 2, text: "" });
    expect(tokenAt("-ho", 3)).toEqual({ start: 1, end: 3, text: "ho" });
    expect(tokenAt("", 0)).toEqual({ start: 0, end: 0, text: "" });
  });
});

describe("suggest", () => {
  const hosts = ["a.example.com", "b.example.com"];

  it("offers field keys for a bare prefix", () => {
    expect(suggest("ho", hosts)).toEqual(["host:"]);
    expect(suggest("", hosts)).toContain("method:");
  });

  it("offers known hosts after host:", () => {
    expect(suggest("host:b", hosts)).toEqual(["host:b.example.com"]);
    expect(suggest("host:", hosts)).toHaveLength(2);
  });

  it("offers values for enumerated fields", () => {
    expect(suggest("is:", hosts)).toContain("is:edited");
    expect(suggest("has:b", hosts)).toEqual(["has:body"]);
    expect(suggest("auth:", hosts)).toEqual(["auth:yes", "auth:authn", "auth:no", "auth:unauthn"]);
    expect(suggest("au", hosts)).toEqual(["auth:"]);
    expect(suggest("op:", hosts)).toEqual(["op:query", "op:mutation", "op:subscription"]);
    expect(suggest("kind:gr", hosts)).toEqual(["kind:graphql", "kind:grpc-web"]);
    expect(suggest("has:m", hosts)).toEqual(["has:mismatch"]);
    expect(suggest("has:i", hosts)).toEqual(["has:introspection"]);
    expect(suggest("gq", hosts)).toEqual(["gql:"]);
    expect(suggest("method:p", hosts)).toEqual(["method:POST", "method:PUT", "method:PATCH"]);
  });

  it("offers nothing once the term is complete or unknown", () => {
    expect(suggest("host:a.example.com", hosts)).toEqual([]);
    expect(suggest("zzz", hosts)).toEqual([]);
    expect(suggest("status:2", hosts)).toEqual([]);
  });
});

describe("suggest tab and ctx", () => {
  it("offers the tab: and ctx: keys", () => {
    expect(suggest("ta", [])).toEqual(["tab:"]);
    expect(suggest("ct", [])).toEqual(["ctx:"]);
  });
  it("offers the capture contexts after ctx:", () => {
    expect(suggest("ctx:", [])).toEqual(["ctx:page", "ctx:iframe", "ctx:worker"]);
    expect(suggest("ctx:w", [])).toEqual(["ctx:worker"]);
  });
});

describe("applySuggestion", () => {
  it("replaces only the term under the caret and moves the caret after it", () => {
    expect(applySuggestion("method:POST ho", 14, "host:")).toEqual({
      query: "method:POST host:",
      caret: 17,
    });
    expect(applySuggestion("ho status:2xx", 2, "host:")).toEqual({
      query: "host: status:2xx",
      caret: 5,
    });
  });

  it("keeps a negation prefix", () => {
    expect(applySuggestion("-ho", 3, "host:")).toEqual({ query: "-host:", caret: 6 });
  });
});
