import { describe, expect, it } from "vitest";
import { sliceRawHttp } from "./http-slice";
import { MAX_JSON_DEPTH, jsonAdapter } from "./json";
import { MAX_JSON_ARRAY_INDEX, parseJsonPath } from "./json-edit";
import { DEFAULT_MAX_PARAMS } from "./urlencoded";

describe("jsonAdapter", () => {
  it("flattens nested objects and arrays while preserving value types and spans", () => {
    const body = '{"a":{"b":[{"c":"123"}]},"rows":[{"id":42,"ok":true,"empty":null}]}';
    const raw = `POST /api HTTP/1.1\r\nContent-Type: application/json\r\n\r\n${body}`;
    const res = jsonAdapter.parse(sliceRawHttp(raw));

    expect(res.errors).toEqual([]);
    expect(res.truncated).toBe(false);
    expect(res.rows.map((r) => [r.name, r.value, r.type])).toEqual([
      ["a.b[0].c", "123", "string"],
      ["rows[0].id", "42", "number"],
      ["rows[0].ok", "true", "boolean"],
      ["rows[0].empty", "null", "null"],
    ]);

    const cSpan = res.rows[0]?.span ?? { start: 0, end: 0 };
    expect(raw.slice(cSpan.start, cSpan.end)).toBe('"123"');
    const idSpan = res.rows[1]?.span ?? { start: 0, end: 0 };
    expect(raw.slice(idSpan.start, idSpan.end)).toBe("42");
  });

  it("parses JSON response bodies including +json media types", () => {
    const raw =
      'HTTP/1.1 400 Bad Request\r\nContent-Type: application/problem+json\r\n\r\n{"detail":"invalid","code":400}';
    const res = jsonAdapter.parse(sliceRawHttp(raw));
    expect(res.errors).toEqual([]);
    expect(res.rows.map((r) => [r.name, r.value, r.type])).toEqual([
      ["detail", "invalid", "string"],
      ["code", "400", "number"],
    ]);
  });

  it("returns an inline error on malformed JSON and refuses destructive edits", () => {
    const raw = 'POST /api HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"broken": ';
    const parsed = jsonAdapter.parse(sliceRawHttp(raw));
    expect(parsed.rows).toEqual([]);
    expect(parsed.errors.length).toBe(1);
    expect(parsed.errors[0]).toMatch(/Malformed JSON/i);

    const applied = jsonAdapter.applyEdits?.(raw, [
      { type: "add", location: "json", name: "a", value: "1" },
    ]);
    expect(applied?.ok).toBe(false);
    expect(applied?.raw).toBe(raw);
    expect(applied?.errors[0]).toMatch(/Malformed JSON/i);
  });

  it("enforces MAX_JSON_DEPTH without stack overflow and sets truncated: true", () => {
    let deep = '{"leaf":1}';
    for (let i = 0; i < MAX_JSON_DEPTH; i++) {
      deep = `{"n":${deep}}`;
    }
    const raw = `POST / HTTP/1.1\r\nContent-Type: application/json\r\n\r\n${deep}`;
    const res = jsonAdapter.parse(sliceRawHttp(raw));
    expect(res.truncated).toBe(true);
    expect(res.rows).toEqual([]);

    // Exact depth limit (32) still parses without truncation.
    let atLimit = "99";
    for (let i = 0; i < MAX_JSON_DEPTH; i++) {
      atLimit = `{"n":${atLimit}}`;
    }
    const okRes = jsonAdapter.parse(
      sliceRawHttp(`POST / HTTP/1.1\r\nContent-Type: application/json\r\n\r\n${atLimit}`),
    );
    expect(okRes.truncated).toBe(false);
    expect(okRes.rows.length).toBe(1);
  });

  it("enforces MAX_PARAMS cap and reports totalCount", () => {
    const entries: string[] = [];
    for (let i = 0; i < DEFAULT_MAX_PARAMS + 250; i++) {
      entries.push(`"k${i}":${i}`);
    }
    const raw = `POST / HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{${entries.join(",")}}`;
    const res = jsonAdapter.parse(sliceRawHttp(raw));
    expect(res.truncated).toBe(true);
    expect(res.rows.length).toBe(DEFAULT_MAX_PARAMS);
    expect(res.totalCount).toBe(DEFAULT_MAX_PARAMS + 250);
  });

  it("preserves indentation and formatting across edit, add, remove, and batched array deletes", () => {
    const pretty4 = [
      "POST /api HTTP/1.1",
      "Content-Type: application/json",
      "",
      "{",
      '    "user": {',
      '        "name": "alice",',
      '        "age": 30',
      "    },",
      '    "tags": [',
      '        "a",',
      '        "b",',
      '        "c"',
      "    ]",
      "}",
      "",
    ].join("\r\n");

    const res = jsonAdapter.applyEdits?.(pretty4, [
      { type: "edit", id: "json:0", name: "user.displayName", value: "bob" },
      { type: "edit", id: "json:1", value: "31" },
      { type: "remove", id: "json:2" },
      { type: "remove", id: "json:4" },
      { type: "add", location: "json", name: "meta.active", value: "true", valueType: "boolean" },
    ]);

    expect(res?.ok).toBe(true);
    expect(res?.raw).toBe(
      [
        "POST /api HTTP/1.1",
        "Content-Type: application/json",
        "",
        "{",
        '    "user": {',
        '        "displayName": "bob",',
        '        "age": 31',
        "    },",
        '    "tags": [',
        '        "b"',
        "    ],",
        '    "meta": {',
        '        "active": true',
        "    }",
        "}",
        "",
      ].join("\r\n"),
    );

    const minified = 'POST / HTTP/1.1\nContent-Type: application/json\n\n{"a":1,"b":"2"}';
    const minEdit = jsonAdapter.applyEdits?.(minified, [
      { type: "edit", id: "json:1", value: "3" },
      { type: "add", location: "json", name: "c", value: "null", valueType: "null" },
    ]);
    expect(minEdit?.raw).toBe(
      'POST / HTTP/1.1\nContent-Type: application/json\n\n{"a":1,"b":"3","c":null}',
    );
  });

  it("handles __proto__ and dotted keys safely", () => {
    const raw = 'POST / HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"a.b":1}';
    const parsed = jsonAdapter.parse(sliceRawHttp(raw));
    expect(parsed.rows[0]?.name).toBe('["a.b"]');

    const edited = jsonAdapter.applyEdits?.(raw, [
      { type: "edit", id: "json:0", value: "2" },
      { type: "add", location: "json", name: "__proto__.polluted", value: "no" },
    ]);
    expect(edited?.ok).toBe(true);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(edited?.raw).toContain('"a.b":2');
  });

  it("rejects malformed paths, huge array indices, and over-deep paths", () => {
    expect(parseJsonPath("a..b")).toBeNull();
    expect(parseJsonPath("a.[0]")).toBeNull();
    expect(parseJsonPath("a[0]b")).toBeNull();
    expect(parseJsonPath(`a[${MAX_JSON_ARRAY_INDEX + 1}]`)).toBeNull();
    expect(parseJsonPath("a.".repeat(10_000) + "b")).toBeNull();
    expect(parseJsonPath("a[100000000]")).toBeNull();

    const raw = 'POST / HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"a":1}';
    const bigAdd = jsonAdapter.applyEdits?.(raw, [
      { type: "add", location: "json", name: "arr[100000000]", value: "x" },
    ]);
    expect(bigAdd?.ok).toBe(false);
    expect(bigAdd?.raw).toBe(raw);
  });

  it("keeps minified trailing-newline JSON minified, supports array reorder, null->empty, and sibling spans after deep subtree", () => {
    const minNl =
      'POST / HTTP/1.1\nContent-Type: application/json\n\n{"a":1,"n":null,"arr":["x","y"]}\n';
    const edited = jsonAdapter.applyEdits?.(minNl, [
      { type: "edit", id: "json:1", value: "" },
      { type: "reorder", location: "json", ids: ["json:3", "json:2"] },
    ]);
    expect(edited?.ok).toBe(true);
    expect(edited?.raw).toBe(
      'POST / HTTP/1.1\nContent-Type: application/json\n\n{"a":1,"n":"","arr":["y","x"]}\n',
    );

    // Over-deep subtree followed by valid sibling still gives sibling its span.
    let deep = "1";
    for (let i = 0; i < MAX_JSON_DEPTH + 1; i++) deep = `{"x":${deep}}`;
    const withSibling = `POST / HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"deep":${deep},"after":"ok"}`;
    const parsed = jsonAdapter.parse(sliceRawHttp(withSibling));
    expect(parsed.truncated).toBe(true);
    const afterRow = parsed.rows.find((r) => r.name === "after");
    expect(afterRow?.value).toBe("ok");
    const span = afterRow?.span ?? { start: 0, end: 0 };
    expect(withSibling.slice(span.start, span.end)).toBe('"ok"');
  });

  it("reports truncated text bodies cleanly without Misreporting Malformed JSON", () => {
    const raw =
      'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"partial":\r\n[body truncated]';
    const parsed = jsonAdapter.parse(sliceRawHttp(raw));
    expect(parsed.truncated).toBe(true);
    expect(parsed.errors).toEqual(["JSON body was truncated"]);

    const edited = jsonAdapter.applyEdits?.(raw, [
      { type: "add", location: "json", name: "a", value: "1" },
    ]);
    expect(edited?.ok).toBe(false);
    expect(edited?.errors[0]).toMatch(/truncated/i);
  });

  it("handles huge flat arrays without excessive memory allocation", () => {
    const arr = new Array<number>(60_000).fill(1);
    const raw = `POST / HTTP/1.1\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(arr)}`;
    const parsed = jsonAdapter.parse(sliceRawHttp(raw));
    expect(parsed.truncated).toBe(true);
    expect(parsed.rows.length).toBe(1000);
    expect(parsed.rows[0]?.name).toBe("[0]");
  });

  it("sets Content-Type when adding to an empty body without Content-Type, and rejects incompatible Content-Type", () => {
    const emptyNoCt = "POST / HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const added = jsonAdapter.applyEdits?.(emptyNoCt, [
      { type: "add", location: "json", name: "a", value: "1", valueType: "number" },
    ]);
    expect(added?.ok).toBe(true);
    expect(added?.raw).toBe(
      'POST / HTTP/1.1\r\nHost: example.com\r\nContent-Type: application/json\r\n\r\n{\r\n  "a": 1\r\n}',
    );
    expect(jsonAdapter.parse(sliceRawHttp(added?.raw ?? "")).rows).toHaveLength(1);

    const emptyPlain = "POST / HTTP/1.1\r\nContent-Type: text/plain\r\n\r\n";
    const rejected = jsonAdapter.applyEdits?.(emptyPlain, [
      { type: "add", location: "json", name: "a", value: "1" },
    ]);
    expect(rejected?.ok).toBe(false);
    expect(rejected?.raw).toBe(emptyPlain);
  });
});
