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
});
