import { describe, expect, it, vi } from "vitest";
import type { HistoryEntryDto } from "../../src/shared/dto";
import { loadScope } from "./scope";
import { MAX_EXCHANGES } from "./prompt";

function entry(id: number, incognito: boolean | undefined): HistoryEntryDto {
  return {
    id,
    requestId: `r${id}`,
    contextType: "page",
    resourceType: "Fetch",
    startedAt: id,
    state: "complete",
    tabTitle: "secret title",
    flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
    ...(incognito === undefined ? {} : { incognito }),
    request: {
      method: "GET",
      url: `https://example.com/${id}`,
      httpVersion: "HTTP/1.1",
      headers: [],
    },
  } as HistoryEntryDto;
}

const fetchFrom = (flags: Record<number, boolean | undefined | "missing">) => async (id: number) =>
  flags[id] === "missing" ? null : entry(id, flags[id] as boolean | undefined);

describe("loadScope", () => {
  it("loads the selected entries", async () => {
    const res = await loadScope({
      scope: "selected",
      selection: [1, 2],
      visible: [5, 6, 7],
      fetchEntry: fetchFrom({ 1: false, 2: false }),
    });
    expect(res.exchanges.map((e) => e.request.url)).toEqual([
      "https://example.com/1",
      "https://example.com/2",
    ]);
    expect(res).toMatchObject({ total: 2, cutBy: 0, missing: 0, excluded: 0, aborted: false });
  });

  it("caps the filtered view and states how many were cut", async () => {
    const visible = Array.from({ length: MAX_EXCHANGES + 7 }, (_, i) => i + 1);
    const flags = Object.fromEntries(visible.map((id) => [id, false]));
    const fetchEntry = vi.fn(fetchFrom(flags));
    const res = await loadScope({ scope: "filter", selection: [], visible, fetchEntry });
    expect(res.exchanges).toHaveLength(MAX_EXCHANGES);
    expect(res.cutBy).toBe(7);
    expect(res.total).toBe(MAX_EXCHANGES + 7);
    expect(fetchEntry).toHaveBeenCalledTimes(MAX_EXCHANGES);
  });

  it("fails closed on incognito or unknown tabs and counts missing entries", async () => {
    const res = await loadScope({
      scope: "filter",
      selection: [],
      visible: [1, 2, 3, 4],
      fetchEntry: fetchFrom({ 1: false, 2: true, 3: undefined, 4: "missing" }),
    });
    expect(res.exchanges.map((e) => e.request.url)).toEqual(["https://example.com/1"]);
    expect(res.excluded).toBe(2);
    expect(res.missing).toBe(1);
  });

  it("never carries the tab title", async () => {
    const res = await loadScope({
      scope: "selected",
      selection: [1],
      visible: [],
      fetchEntry: fetchFrom({ 1: false }),
    });
    expect(JSON.stringify(res.exchanges)).not.toContain("secret title");
  });

  it("stops when aborted and reports progress", async () => {
    const ctl = new AbortController();
    const progress: number[] = [];
    const res = await loadScope({
      scope: "filter",
      selection: [],
      visible: [1, 2, 3],
      fetchEntry: async (id) => {
        if (id === 2) ctl.abort();
        return entry(id, false);
      },
      signal: ctl.signal,
      onProgress: (done) => progress.push(done),
    });
    expect(res.aborted).toBe(true);
    expect(progress).toEqual([1, 2]);
  });

  it("handles an empty scope", async () => {
    const res = await loadScope({
      scope: "filter",
      selection: [],
      visible: [],
      fetchEntry: vi.fn(),
    });
    expect(res).toMatchObject({ exchanges: [], total: 0, cutBy: 0 });
  });
});
