import { describe, expect, it } from "vitest";
import { applyUrlEncodedEdits, parseUrlEncoded } from "./urlencoded";

describe("urlencoded", () => {
  it("avoids double & when adding after a trailing &", () => {
    const res = applyUrlEncodedEdits(
      "a=1&",
      [{ type: "add", location: "query", name: "b", value: "2" }],
      { location: "query", defaultEncoding: "percent" },
    );
    expect(res.ok).toBe(true);
    expect(res.raw).toBe("a=1&b=2");
  });

  it("cleans leading and trailing & exposed by remove without touching inner untouched tokens", () => {
    expect(
      applyUrlEncodedEdits("a=1&&b=2", [{ type: "remove", id: "query:0" }], {
        location: "query",
        defaultEncoding: "percent",
      }).raw,
    ).toBe("b=2");

    expect(
      applyUrlEncodedEdits("a=1&b=2&", [{ type: "remove", id: "query:1" }], {
        location: "query",
        defaultEncoding: "percent",
      }).raw,
    ).toBe("a=1");

    expect(
      applyUrlEncodedEdits("&a=1&b=2", [{ type: "remove", id: "query:0" }], {
        location: "query",
        defaultEncoding: "percent",
      }).raw,
    ).toBe("b=2");

    expect(
      applyUrlEncodedEdits("a=1&&b=2&c=3", [{ type: "remove", id: "query:2" }], {
        location: "query",
        defaultEncoding: "percent",
      }).raw,
    ).toBe("a=1&&b=2");
  });

  it("keeps rawValue byte-identical when editing only name and passing unchanged value", () => {
    const res = applyUrlEncodedEdits(
      "old=hello+world",
      [{ type: "edit", id: "query:0", name: "renamed", value: "hello world" }],
      { location: "query", defaultEncoding: "percent" },
    );
    expect(res.ok).toBe(true);
    expect(res.raw).toBe("renamed=hello+world");
  });

  it("respects maxParams cap and reports totalCount", () => {
    const parsed = parseUrlEncoded("a=1&b=2&c=3&d=4", { location: "form", maxParams: 2 });
    expect(parsed.truncated).toBe(true);
    expect(parsed.rows.length).toBe(2);
    expect(parsed.totalCount).toBe(4);
  });
});
