import { describe, expect, it } from "vitest";
import { sliceRawHttp } from "./http-slice";
import { queryAdapter } from "./query";

describe("queryAdapter", () => {
  it("preserves order, duplicate keys, raw vs decoded values, and exact start-line spans", () => {
    const raw =
      "GET /search?q=hello+world&tag=one&tag=two&pct=%7btest%7d&flag&empty= HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const res = queryAdapter.parse(sliceRawHttp(raw));

    expect(res.errors).toEqual([]);
    expect(res.truncated).toBe(false);
    expect(res.rows.map((r) => [r.id, r.name, r.value, r.rawValue])).toEqual([
      ["query:0", "q", "hello world", "hello+world"],
      ["query:1", "tag", "one", "one"],
      ["query:2", "tag", "two", "two"],
      ["query:3", "pct", "{test}", "%7btest%7d"],
      ["query:4", "flag", "", ""],
      ["query:5", "empty", "", ""],
    ]);

    for (const row of res.rows) {
      expect(row.span).toBeDefined();
      const span = row.span ?? { start: 0, end: 0 };
      const slice = raw.slice(span.start, span.end);
      expect(slice.startsWith(row.name)).toBe(true);
    }
    const qSpan = res.rows[0]?.span ?? { start: 0, end: 0 };
    expect(raw.slice(qSpan.start, qSpan.end)).toBe("q=hello+world");
    const flagSpan = res.rows[4]?.span ?? { start: 0, end: 0 };
    expect(raw.slice(flagSpan.start, flagSpan.end)).toBe("flag");
  });

  it("handles malformed percent sequences without throwing", () => {
    const raw = "GET /?a=100%25&b=%ZZ&c=%E0%A4&d=%C3%A9%FF&e=ok%201 HTTP/1.1\r\n\r\n";
    const res = queryAdapter.parse(sliceRawHttp(raw));
    expect(res.rows.map((r) => [r.name, r.value, r.rawValue])).toEqual([
      ["a", "100%", "100%25"],
      ["b", "%ZZ", "%ZZ"],
      ["c", "%E0%A4", "%E0%A4"],
      ["d", "é%FF", "%C3%A9%FF"],
      ["e", "ok 1", "ok%201"],
    ]);
  });

  it("keeps untouched params byte-identical across edit, add, remove, and reorder", () => {
    const raw =
      "GET /items?keep=%7bA%7d&editMe=a+b&flag&dup=1&dup=2#top HTTP/1.1\r\nHost: example.com\r\n\r\n";

    const edited = queryAdapter.applyEdits?.(raw, [
      { type: "edit", id: "query:1", value: "x y", encoding: "percent" },
      { type: "add", location: "query", name: "new key", value: "hi there", encoding: "form" },
    ]);
    expect(edited?.ok).toBe(true);
    expect(edited?.raw).toBe(
      "GET /items?keep=%7bA%7d&editMe=x%20y&flag&dup=1&dup=2&new+key=hi+there#top HTTP/1.1\r\nHost: example.com\r\n\r\n",
    );

    const reordered = queryAdapter.applyEdits?.(raw, [
      { type: "reorder", location: "query", ids: ["query:4", "query:0", "query:2"] },
    ]);
    expect(reordered?.ok).toBe(true);
    expect(reordered?.raw).toBe(
      "GET /items?dup=2&keep=%7bA%7d&flag&editMe=a+b&dup=1#top HTTP/1.1\r\nHost: example.com\r\n\r\n",
    );

    const removed = queryAdapter.applyEdits?.(raw, [{ type: "remove", id: "query:3" }]);
    expect(removed?.ok).toBe(true);
    expect(removed?.raw).toBe(
      "GET /items?keep=%7bA%7d&editMe=a+b&flag&dup=2#top HTTP/1.1\r\nHost: example.com\r\n\r\n",
    );
  });

  it("adds query string cleanly when absent and removes ? when last param is deleted", () => {
    const noQuery = "GET /users#bio HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const added = queryAdapter.applyEdits?.(noQuery, [
      { type: "add", location: "query", name: "a", value: "1 2", encoding: "percent" },
    ]);
    expect(added?.raw).toBe("GET /users?a=1%202#bio HTTP/1.1\r\nHost: example.com\r\n\r\n");

    const removed = queryAdapter.applyEdits?.(added?.raw ?? "", [
      { type: "remove", id: "query:0" },
    ]);
    expect(removed?.raw).toBe(noQuery);
  });

  it("detects double-encoded badge on decoded query params", () => {
    const raw = "GET /?next=%252Fadmin%253Fx%253D1 HTTP/1.1\r\n\r\n";
    const res = queryAdapter.parse(sliceRawHttp(raw));
    expect(res.rows[0]?.value).toBe("%2Fadmin%3Fx%3D1");
    expect(res.rows[0]?.badges).toContain("double-encoded");
  });
});
