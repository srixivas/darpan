import { describe, expect, it } from "vitest";
import { expectNearLinear } from "../../../test/support/scaling";
import { applyHttpParamEdits, parseHttpParams } from "./index";
import type { ParamAdapter } from "./types";

describe("parseHttpParams & applyHttpParamEdits", () => {
  it("parses and edits query + JSON body params together cleanly", () => {
    const raw =
      'POST /items?page=1&keep=%7braw%7d HTTP/1.1\r\nHost: example.com\r\nContent-Type: application/json\r\n\r\n{\n  "name": "widget",\n  "count": 2\n}';

    const parsed = parseHttpParams(raw);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map((r) => [r.id, r.location, r.name, r.value, r.type])).toEqual([
      ["query:0", "query", "page", "1", "number"],
      ["query:1", "query", "keep", "{raw}", "string"],
      ["json:0", "json", "name", "widget", "string"],
      ["json:1", "json", "count", "2", "number"],
    ]);

    const updated = applyHttpParamEdits(raw, [
      { type: "edit", id: "query:0", value: "2" },
      { type: "edit", id: "json:1", value: "5" },
      { type: "add", location: "json", name: "active", value: "true", valueType: "boolean" },
    ]);

    expect(updated.ok).toBe(true);
    expect(updated.raw).toBe(
      'POST /items?page=2&keep=%7braw%7d HTTP/1.1\r\nHost: example.com\r\nContent-Type: application/json\r\n\r\n{\n  "name": "widget",\n  "count": 5,\n  "active": true\n}',
    );
  });

  it("ignores placeholder bodies without false JSON/form errors while keeping query params", () => {
    const raw =
      "GET /download?id=99 HTTP/1.1\r\nContent-Type: application/json\r\n\r\n[binary body: 4 bytes — view as hex]";
    const parsed = parseHttpParams(raw);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map((r) => [r.name, r.value])).toEqual([["id", "99"]]);
  });

  it("handles empty inputs, missing headers, and response JSON safely", () => {
    expect(parseHttpParams("")).toEqual({
      rows: [],
      truncated: false,
      totalCount: 0,
      errors: [],
    });

    const missingHeaders = 'POST /x?a=1 HTTP/1.1\r\n\r\n{"k":"v"}';
    const parsed = parseHttpParams(missingHeaders);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map((r) => [r.location, r.name, r.value])).toEqual([
      ["query", "a", "1"],
      ["json", "k", "v"],
    ]);

    const responseRaw =
      'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":true,"user":{"id":7}}';
    const resParsed = parseHttpParams(responseRaw);
    expect(resParsed.rows.map((r) => [r.name, r.value, r.type])).toEqual([
      ["ok", "true", "boolean"],
      ["user.id", "7", "number"],
    ]);

    const editedResp = applyHttpParamEdits(responseRaw, [
      { type: "edit", id: "json:1", value: "9" },
    ]);
    expect(editedResp.ok).toBe(true);
    expect(editedResp.raw).toBe(
      'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":true,"user":{"id":9}}',
    );
  });

  it("processes >1 MB bodies cleanly within linear time bounds", () => {
    expectNearLinear((n) => {
      const bigVal = "x".repeat(n);
      const bigForm = `POST /big HTTP/1.1\r\nContent-Type: application/x-www-form-urlencoded\r\n\r\na=${bigVal}&b=2`;
      const bigJson = `POST /big HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"blob":"${bigVal}","n":1}`;
      const formRes = parseHttpParams(bigForm);
      const jsonRes = parseHttpParams(bigJson);
      expect(formRes.rows.length).toBe(2);
      expect(formRes.rows[1]?.value).toBe("2");
      expect(jsonRes.rows.length).toBe(2);
      expect(jsonRes.rows[1]?.value).toBe("1");
    }, 300_000);
  });

  it("supports modular custom adapters, extraTabs location routing, and extensible badges/types", () => {
    const graphqlAdapter: ParamAdapter = {
      id: "graphql",
      location: "graphql",
      locations: ["graphql-vars"],
      label: "GraphQL",
      supportsResponse: false,
      parse(input) {
        if (!input.body.includes('"query"')) {
          return { rows: [], truncated: false, totalCount: 0, errors: [] };
        }
        return {
          rows: [
            {
              id: "graphql-vars:0",
              location: "graphql-vars",
              name: "operation",
              value: "GetUser",
              type: "graphql-op",
              badges: ["custom-marker"],
            },
          ],
          truncated: false,
          totalCount: 1,
          errors: [],
          extraTabs: [{ id: "graphql", label: "GraphQL", location: "graphql-vars", count: 1 }],
        };
      },
      applyEdits(raw, ops) {
        const first = ops[0];
        if (first?.type === "add" && first.location === "graphql-vars") {
          return { ok: true, raw: `${raw}#${first.name}=${first.value}`, errors: [] };
        }
        return { ok: true, raw, errors: [] };
      },
    };

    const raw =
      'POST /graphql HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"query":"query GetUser { me { id } }"}';
    const res = parseHttpParams(raw, [graphqlAdapter]);
    expect(res.rows[0]?.location).toBe("graphql-vars");
    expect(res.rows[0]?.badges).toEqual(["custom-marker"]);
    expect(res.extraTabs).toEqual([
      { id: "graphql", label: "GraphQL", location: "graphql-vars", count: 1 },
    ]);

    const added = applyHttpParamEdits(
      raw,
      [{ type: "add", location: "graphql-vars", name: "id", value: "42" }],
      [graphqlAdapter],
    );
    expect(added.ok).toBe(true);
    expect(added.raw).toContain("#id=42");
  });

  it("passes optional kind override to applyHttpParamEdits", () => {
    const raw = 'CUSTOM_STATUS 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":true}';
    const res = applyHttpParamEdits(
      raw,
      [{ type: "edit", id: "json:0", value: "false" }],
      undefined,
      { kind: "response" },
    );
    expect(res.ok).toBe(true);
    expect(res.raw).toContain('{"ok":false}');
  });

  it("rejects unknown IDs atomically without partial edits", () => {
    const raw = "GET /?a=1 HTTP/1.1\r\n\r\n";
    const res = applyHttpParamEdits(raw, [
      { type: "edit", id: "query:0", value: "2" },
      { type: "remove", id: "query:999" },
    ]);
    expect(res.ok).toBe(false);
    expect(res.raw).toBe(raw);
    expect(res.errors[0]).toContain("query:999");
  });
});
