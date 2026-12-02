import { describe, expect, it } from "vitest";
import { formAdapter } from "./form";
import { sliceRawHttp } from "./http-slice";

describe("formAdapter", () => {
  it("parses application/x-www-form-urlencoded body preserving order, duplicates, and spans", () => {
    const raw =
      "POST /login HTTP/1.1\r\nHost: example.com\r\nContent-Type: application/x-www-form-urlencoded; charset=utf-8\r\n\r\nuser=alice+smith&role=a&role=b&pct=%7bx%7d";
    const res = formAdapter.parse(sliceRawHttp(raw));

    expect(res.errors).toEqual([]);
    expect(res.rows.map((r) => [r.id, r.name, r.value, r.rawValue])).toEqual([
      ["form:0", "user", "alice smith", "alice+smith"],
      ["form:1", "role", "a", "a"],
      ["form:2", "role", "b", "b"],
      ["form:3", "pct", "{x}", "%7bx%7d"],
    ]);

    const firstSpan = res.rows[0]?.span ?? { start: 0, end: 0 };
    expect(raw.slice(firstSpan.start, firstSpan.end)).toBe("user=alice+smith");
    const lastSpan = res.rows[3]?.span ?? { start: 0, end: 0 };
    expect(raw.slice(lastSpan.start, lastSpan.end)).toBe("pct=%7bx%7d");
  });

  it("supports + (form) and %20 (percent) while keeping untouched params byte-identical", () => {
    const raw =
      "POST /submit HTTP/1.1\nContent-Type: application/x-www-form-urlencoded\n\nkeep=%7b1%7d&a=hello+world&b=foo%20bar";

    const edited = formAdapter.applyEdits?.(raw, [
      { type: "edit", id: "form:1", value: "new val" },
      { type: "edit", id: "form:2", value: "other val", encoding: "percent" },
      { type: "add", location: "form", name: "extra", value: "two words" },
    ]);
    expect(edited?.ok).toBe(true);
    expect(edited?.raw).toBe(
      "POST /submit HTTP/1.1\nContent-Type: application/x-www-form-urlencoded\n\nkeep=%7b1%7d&a=new+val&b=other%20val&extra=two+words",
    );
  });

  it("supports remove and reorder without modifying untouched tokens or headers", () => {
    const raw =
      "POST /x HTTP/1.1\r\nContent-Type: application/x-www-form-urlencoded\r\n\r\na=%7E&b=2&c=3";

    const removed = formAdapter.applyEdits?.(raw, [{ type: "remove", id: "form:1" }]);
    expect(removed?.raw).toBe(
      "POST /x HTTP/1.1\r\nContent-Type: application/x-www-form-urlencoded\r\n\r\na=%7E&c=3",
    );

    const reordered = formAdapter.applyEdits?.(raw, [
      { type: "reorder", location: "form", ids: ["form:2", "form:0", "form:1"] },
    ]);
    expect(reordered?.raw).toBe(
      "POST /x HTTP/1.1\r\nContent-Type: application/x-www-form-urlencoded\r\n\r\nc=3&a=%7E&b=2",
    );
  });

  it("handles malformed % sequences and non-form content types safely", () => {
    const malformed =
      "POST /x HTTP/1.1\r\nContent-Type: application/x-www-form-urlencoded\r\n\r\nq=50%25+%ZZ";
    const res = formAdapter.parse(sliceRawHttp(malformed));
    expect(res.rows[0]?.value).toBe("50% %ZZ");

    const plain = "POST /x HTTP/1.1\r\nContent-Type: text/plain\r\n\r\na=1&b=2";
    expect(formAdapter.parse(sliceRawHttp(plain)).rows).toEqual([]);

    const jsonReq = 'POST /x HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"a":1}';
    const badAdd = formAdapter.applyEdits?.(jsonReq, [
      { type: "add", location: "form", name: "k", value: "v" },
    ]);
    expect(badAdd?.ok).toBe(false);
    expect(badAdd?.raw).toBe(jsonReq);
  });

  it("sets Content-Type when adding to an empty body without Content-Type, and rejects incompatible empty-body Content-Type", () => {
    const emptyNoCt = "POST /x HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const added = formAdapter.applyEdits?.(emptyNoCt, [
      { type: "add", location: "form", name: "a", value: "1 2" },
    ]);
    expect(added?.ok).toBe(true);
    expect(added?.raw).toBe(
      "POST /x HTTP/1.1\r\nHost: example.com\r\nContent-Type: application/x-www-form-urlencoded\r\n\r\na=1+2",
    );
    expect(formAdapter.parse(sliceRawHttp(added?.raw ?? "")).rows).toHaveLength(1);

    const emptyPlain = "POST /x HTTP/1.1\r\nContent-Type: text/plain\r\n\r\n";
    const rejected = formAdapter.applyEdits?.(emptyPlain, [
      { type: "add", location: "form", name: "a", value: "1" },
    ]);
    expect(rejected?.ok).toBe(false);
    expect(rejected?.raw).toBe(emptyPlain);
  });
});
