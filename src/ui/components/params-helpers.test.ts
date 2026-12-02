import { describe, expect, it } from "vitest";
import { DEFAULT_PARAM_ADAPTERS } from "../../shared/params";
import type { ParamAdapter, ParamRow } from "../../shared/params";
import {
  availableAddLocations,
  buildReorderIds,
  buildRowEditOp,
  computeReorderCapabilities,
  dedupeExtraTabs,
  filterAndSortParamRows,
  findSwappedIds,
  formatFileMetaSummary,
  formatParamRowForCopy,
  inferParamEncoding,
  needsStickyNumberDraft,
  remapMapOnRemove,
  remapMapOnSwap,
  remapSetOnRemove,
  remapSetOnSwap,
  truncateAriaLabel,
  truncateDisplayText,
} from "./params-helpers";

const row = (overrides: Partial<ParamRow> & Pick<ParamRow, "id" | "name" | "value">): ParamRow => ({
  location: "query",
  type: "string",
  badges: [],
  ...overrides,
});

describe("inferParamEncoding", () => {
  it("defaults query to percent and form to form when rawValue is absent or neutral", () => {
    expect(inferParamEncoding(row({ id: "query:0", name: "a", value: "x" }))).toBe("percent");
    expect(inferParamEncoding(row({ id: "form:0", location: "form", name: "a", value: "x" }))).toBe(
      "form",
    );
  });

  it("detects explicit + or %20 from rawValue", () => {
    expect(
      inferParamEncoding(row({ id: "query:0", name: "q", value: "a b", rawValue: "a+b" })),
    ).toBe("form");
    expect(
      inferParamEncoding(
        row({ id: "form:0", location: "form", name: "q", value: "a b", rawValue: "a%20b" }),
      ),
    ).toBe("percent");
  });
});

describe("filterAndSortParamRows", () => {
  const rows: ParamRow[] = [
    row({ id: "query:0", location: "query", name: "z", value: "1", type: "number" }),
    row({
      id: "query:1",
      location: "query",
      name: "Alpha",
      value: "eyJhbGciOiJub25lIn0.e30.sig",
      badges: ["jwt"],
    }),
    row({ id: "json:0", location: "json", name: "beta", value: "hello" }),
    row({
      id: "multipart:0",
      location: "multipart",
      name: "upload",
      value: "",
      type: "file",
      readOnly: true,
      fileMeta: { filename: "report.pdf", contentType: "application/pdf", bytes: 128 },
    }),
  ];

  it("filters by sub-tab location and search text across name, value, badge, and filename", () => {
    expect(
      filterAndSortParamRows(rows, {
        activeLocation: "json",
        filterText: "",
        sortMode: "order",
      }).map((x) => x.row.id),
    ).toEqual(["json:0"]);

    expect(
      filterAndSortParamRows(rows, {
        activeLocation: null,
        filterText: "JWT",
        sortMode: "order",
      }).map((x) => x.row.id),
    ).toEqual(["query:1"]);

    expect(
      filterAndSortParamRows(rows, {
        activeLocation: null,
        filterText: "report.pdf",
        sortMode: "order",
      }).map((x) => x.row.id),
    ).toEqual(["multipart:0"]);
  });

  it("sorts stably by order, location, and name while preserving original 0-based index", () => {
    const byName = filterAndSortParamRows(rows, {
      activeLocation: null,
      filterText: "",
      sortMode: "name",
    });
    expect(byName.map((x) => [x.row.name, x.index])).toEqual([
      ["Alpha", 1],
      ["beta", 2],
      ["upload", 3],
      ["z", 0],
    ]);

    const byLoc = filterAndSortParamRows(rows, {
      activeLocation: null,
      filterText: "",
      sortMode: "location",
    });
    expect(byLoc.map((x) => x.row.location)).toEqual(["json", "multipart", "query", "query"]);
  });
});

describe("buildReorderIds", () => {
  it("swaps adjacent rows within the same non-json location", () => {
    const rows: ParamRow[] = [
      row({ id: "query:0", location: "query", name: "a", value: "1" }),
      row({ id: "query:1", location: "query", name: "b", value: "2" }),
      row({ id: "form:0", location: "form", name: "c", value: "3" }),
    ];
    expect(buildReorderIds(rows, "query:0", 1)).toEqual(["query:1", "query:0"]);
    expect(buildReorderIds(rows, "query:0", -1)).toBeNull();
    expect(buildReorderIds(rows, "query:1", 1)).toBeNull();
  });

  it("swaps only JSON siblings sharing the same parent path", () => {
    const rows: ParamRow[] = [
      row({ id: "json:0", location: "json", name: "a", value: "1" }),
      row({ id: "json:1", location: "json", name: "nested.x", value: "10" }),
      row({ id: "json:2", location: "json", name: "nested.y", value: "20" }),
      row({ id: "json:3", location: "json", name: "b", value: "2" }),
    ];
    expect(buildReorderIds(rows, "json:0", 1)).toEqual(["json:3", "json:1", "json:2", "json:0"]);
    expect(buildReorderIds(rows, "json:1", -1)).toBeNull();
    expect(buildReorderIds(rows, "json:1", 1)).toEqual(["json:0", "json:2", "json:1", "json:3"]);
  });
});

describe("formatting and adapter metadata helpers", () => {
  it("formats fileMeta summary and row copy text", () => {
    expect(formatFileMetaSummary({ filename: "a.txt", bytes: 42, contentType: "text/plain" })).toBe(
      "a.txt, 42 bytes, text/plain",
    );
    expect(formatFileMetaSummary({ bytes: 0 })).toBe("0 bytes");

    expect(
      formatParamRowForCopy(row({ id: "query:0", location: "query", name: "k", value: "v" })),
    ).toBe("query\tk\tv");
  });

  it("dedupes extraTabs and filters editable add locations by kind", () => {
    expect(
      dedupeExtraTabs([
        { id: "gql", label: "GraphQL", location: "graphql-vars", count: 2 },
        { id: "gql", label: "Duplicate", location: "graphql-vars", count: 2 },
      ]),
    ).toEqual([{ id: "gql", label: "GraphQL", location: "graphql-vars", count: 2 }]);

    expect(availableAddLocations("request", DEFAULT_PARAM_ADAPTERS).map((x) => x.location)).toEqual(
      ["query", "form", "json", "multipart"],
    );
    expect(
      availableAddLocations("response", DEFAULT_PARAM_ADAPTERS).map((x) => x.location),
    ).toEqual(["json"]);

    const custom: ParamAdapter = {
      id: "gql",
      location: "graphql",
      label: "GraphQL",
      supportsResponse: false,
      parse: () => ({ rows: [], truncated: false, errors: [] }),
    };
    expect(availableAddLocations("request", [custom])).toEqual([]);
  });

  it("builds edit ops and detects sticky number drafts", () => {
    const q = row({ id: "query:0", location: "query", name: "q", value: "a" });
    expect(buildRowEditOp(q, { name: "q", value: "a b", encoding: "form" })).toEqual({
      type: "edit",
      id: "query:0",
      name: "q",
      value: "a b",
      encoding: "form",
    });

    const j = row({ id: "json:0", location: "json", name: "n", value: "2", type: "number" });
    expect(buildRowEditOp(j, { value: "2.0", valueType: "number" })).toEqual({
      type: "edit",
      id: "json:0",
      value: "2.0",
      valueType: "number",
    });
    expect(needsStickyNumberDraft(j, { value: "2.0", valueType: "number" }, true)).toBe(true);
    expect(needsStickyNumberDraft(j, { value: "2.5", valueType: "number" }, true)).toBe(false);
    expect(needsStickyNumberDraft(j, { value: "2.0", valueType: "number" }, false)).toBe(false);
  });

  it("computes reorder capabilities in O(N) and remaps state on swap/remove", () => {
    const rows: ParamRow[] = [
      row({ id: "json:0", location: "json", name: "a", value: "1" }),
      row({ id: "json:1", location: "json", name: "nested.x", value: "10" }),
      row({ id: "json:2", location: "json", name: "nested.y", value: "20" }),
      row({ id: "json:3", location: "json", name: "b", value: "2" }),
    ];
    const caps = computeReorderCapabilities(rows, true);
    expect(caps.get("json:0")).toEqual({ canUp: false, canDown: true });
    expect(caps.get("json:1")).toEqual({ canUp: false, canDown: true });
    expect(caps.get("json:2")).toEqual({ canUp: true, canDown: false });
    expect(caps.get("json:3")).toEqual({ canUp: true, canDown: false });
    expect(computeReorderCapabilities(rows, false).size).toBe(0);

    expect(findSwappedIds(rows, "json:1", 1)).toEqual(["json:1", "json:2"]);

    const encMap = new Map<string, string>([
      ["form:0", "percent"],
      ["form:2", "form"],
      ["query:0", "percent"],
    ]);
    expect(remapMapOnSwap(encMap, "form:0", "form:1")).toEqual(
      new Map([
        ["form:1", "percent"],
        ["form:2", "form"],
        ["query:0", "percent"],
      ]),
    );
    expect(remapMapOnRemove(encMap, "form:0", "form")).toEqual(
      new Map([
        ["form:1", "form"],
        ["query:0", "percent"],
      ]),
    );

    const expSet = new Set(["form:0", "form:2", "query:0"]);
    expect(remapSetOnSwap(expSet, "form:0", "form:1")).toEqual(
      new Set(["form:1", "form:2", "query:0"]),
    );
    expect(remapSetOnRemove(expSet, "form:0", "form")).toEqual(new Set(["form:1", "query:0"]));
  });

  it("excludes incompatible body locations when raw has an explicit Content-Type and truncates long display/aria text", () => {
    const plainRaw = "POST / HTTP/1.1\r\nContent-Type: text/plain\r\n\r\nhello";
    expect(
      availableAddLocations("request", DEFAULT_PARAM_ADAPTERS, plainRaw).map((x) => x.location),
    ).toEqual(["query"]);

    const jsonRaw = "POST / HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{}";
    expect(
      availableAddLocations("request", DEFAULT_PARAM_ADAPTERS, jsonRaw).map((x) => x.location),
    ).toEqual(["query", "json"]);

    expect(truncateDisplayText("abcd", 4)).toBe("abcd");
    expect(truncateDisplayText("abcde", 4)).toBe("abcd… (truncated)");
    expect(truncateAriaLabel("abcde", 4)).toBe("abcd…");
  });
});
