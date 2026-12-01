import { describe, expect, it } from "vitest";
import { prettyPrint } from "./pretty";

describe("prettyPrint", () => {
  it("formats JSON", () => {
    expect(prettyPrint('{"a":[1,2],"b":{"c":null}}', "application/json")).toBe(
      '{\n  "a": [\n    1,\n    2\n  ],\n  "b": {\n    "c": null\n  }\n}',
    );
  });
  it("detects JSON by +json suffix and by content", () => {
    expect(prettyPrint('{"a":1}', "application/vnd.api+json")).toContain('\n  "a": 1');
    expect(prettyPrint('{"a":1}', undefined)).toContain('\n  "a": 1');
  });
  it("falls back to raw on invalid JSON", () => {
    expect(prettyPrint("{oops", "application/json")).toBe("{oops");
  });
  it("indents XML and HTML lightly", () => {
    expect(prettyPrint("<a><b>x</b><c/></a>", "text/xml")).toBe("<a>\n  <b>x</b>\n  <c/>\n</a>");
    expect(prettyPrint("<div><p>hi</p><br></div>", "text/html")).toBe(
      "<div>\n  <p>hi</p>\n  <br>\n</div>",
    );
  });
  it("returns other types unchanged", () => {
    expect(prettyPrint("a=1&b=2", "text/plain")).toBe("a=1&b=2");
    expect(prettyPrint("", "application/json")).toBe("");
  });
  it("formats a long run of '<' in linear time", () => {
    const input = "<".repeat(200_000);
    const t = performance.now();
    prettyPrint(input, "text/html");
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it("keeps a stray '<' from swallowing the next tag", () => {
    expect(prettyPrint("<p>x < y</p>", "text/html")).toBe("<p>\n  x\n  <\n  y\n</p>");
  });
  it("bounds indentation for deeply nested markup", () => {
    const out = prettyPrint("<a>".repeat(40_000), "text/html");
    const widest = Math.max(...out.split("\n").map((l) => l.length - l.trimStart().length));
    expect(widest).toBeLessThanOrEqual(64);
  });
});
