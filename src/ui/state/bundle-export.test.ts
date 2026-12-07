import { describe, expect, it } from "vitest";
import type { HistoryEntryDto } from "../../shared/dto";
import { bundleFileName, loadBundleInputs, scopeIds } from "./bundle-export";

const entry = (id: number, tabId?: number): HistoryEntryDto => ({
  id,
  requestId: `r${id}`,
  contextType: "page",
  resourceType: "XHR",
  startedAt: id,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  ...(tabId === undefined ? {} : { tabId }),
  request: {
    method: "GET",
    url: `https://example.com/${id}`,
    httpVersion: "HTTP/1.1",
    headers: [],
  },
});

describe("scopeIds", () => {
  it("selected scope is the one id, or nothing without a selection", () => {
    expect(scopeIds("selected", 4, [1, 2])).toEqual({ ids: [4], cutBy: 0 });
    expect(scopeIds("selected", null, [1, 2]).ids).toEqual([]);
  });

  it("filter scope is capped and reports how many were cut", () => {
    expect(scopeIds("filter", null, [1, 2, 3, 4, 5], 3)).toEqual({ ids: [1, 2, 3], cutBy: 2 });
    expect(scopeIds("filter", null, [1], 3)).toEqual({ ids: [1], cutBy: 0 });
  });
});

describe("bundleFileName", () => {
  it("is a stable timestamped name with the right extension", () => {
    const at = new Date("2026-01-02T03:04:05.678Z");
    expect(bundleFileName(at, "json")).toBe("darpan-bundle-20260102-030405.json");
    expect(bundleFileName(at, "markdown")).toBe("darpan-bundle-20260102-030405.md");
  });
});

describe("loadBundleInputs", () => {
  it("fetches in order, counts missing entries and marks incognito tabs", async () => {
    const map = new Map([
      [1, entry(1, 10)],
      [3, entry(3, 11)],
    ]);
    const { inputs, missing } = await loadBundleInputs(
      [1, 2, 3],
      async (id) => map.get(id) ?? null,
      async (tab) => tab === 11,
    );
    expect(missing).toBe(1);
    expect(inputs.map((i) => i.incognito)).toEqual([false, true]);
    expect(inputs[0]?.request.url).toBe("https://example.com/1");
  });
});
