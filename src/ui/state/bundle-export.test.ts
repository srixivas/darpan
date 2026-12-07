import { describe, expect, it } from "vitest";
import type { HistoryEntryDto } from "../../shared/dto";
import { encodeBundle } from "../../shared/bundle";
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
  it("never asks a tab: an entry with no recorded flag stays unknown", async () => {
    const map = new Map<number, HistoryEntryDto>([
      [1, { ...entry(1, 10), incognito: false }],
      [2, { ...entry(2, 11), incognito: true }],
      [3, entry(3, 12)],
    ]);
    const { inputs, missing } = await loadBundleInputs(
      [1, 2, 3, 4],
      async (id) => map.get(id) ?? null,
    );
    expect(missing).toBe(1);
    expect(inputs.map((i) => i.incognito)).toEqual([false, true, undefined]);
    // Unknown is excluded by the encoder even though a lookup might have said "not incognito".
    const encoded = encodeBundle(inputs);
    expect(encoded.ok && encoded.bundle.entries.map((e) => e.request.url)).toEqual([
      "https://example.com/1",
    ]);
    expect(encoded.ok && encoded.bundle.summary.excludedIncognitoOrUnknown).toBe(2);
  });

  it("reports progress and stops when aborted", async () => {
    const ctl = new AbortController();
    const progress: Array<[number, number]> = [];
    const out = await loadBundleInputs(
      [1, 2, 3],
      async (id) => ({ ...entry(id, 1), incognito: false }),
      {
        onProgress: (d, n) => {
          progress.push([d, n]);
          if (d === 2) ctl.abort();
        },
        signal: ctl.signal,
      },
    );
    expect(progress).toEqual([
      [1, 3],
      [2, 3],
    ]);
    expect(out.inputs).toHaveLength(2);
    expect(out.aborted).toBe(true);
  });
});
