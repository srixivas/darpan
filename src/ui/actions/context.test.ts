import { describe, expect, it, vi } from "vitest";
import type { HistoryEntryDto, HistorySummaryDto } from "../../shared/dto";
import {
  resolveHistoryEntry,
  type HistoryDetailActionCtx,
  type HistoryRowActionCtx,
} from "./context";

const summary: HistorySummaryDto = {
  id: 7,
  requestId: "r7",
  contextType: "page",
  resourceType: "XHR",
  startedAt: 100,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  method: "POST",
  url: "https://example.com/api",
  status: 200,
};

const fullEntry: HistoryEntryDto = {
  id: 7,
  requestId: "r7",
  contextType: "page",
  resourceType: "XHR",
  startedAt: 100,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  request: {
    method: "POST",
    url: "https://example.com/api",
    httpVersion: "HTTP/1.1",
    headers: [],
  },
};

describe("ActionCtx history entry resolution", () => {
  it("returns the already-loaded entry from history-detail without fetching", async () => {
    const fetchEntry = vi.fn(async () => null);
    const ctx: HistoryDetailActionCtx = {
      surface: "history-detail",
      entry: fullEntry,
      entries: [summary],
      fetchEntry,
      selectHistoryEntry: () => undefined,
      openTab: () => undefined,
    };
    await expect(resolveHistoryEntry(ctx)).resolves.toBe(fullEntry);
    expect(fetchEntry).not.toHaveBeenCalled();
  });

  it("uses preloaded entry on history-row when available", async () => {
    const fetchEntry = vi.fn(async () => null);
    const ctx: HistoryRowActionCtx = {
      surface: "history-row",
      summary,
      entry: fullEntry,
      entries: [summary],
      fetchEntry,
      selectHistoryEntry: () => undefined,
      openTab: () => undefined,
    };
    await expect(resolveHistoryEntry(ctx)).resolves.toBe(fullEntry);
    expect(fetchEntry).not.toHaveBeenCalled();
  });

  it("fetches entry on demand via fetchEntry(summary.id) when history-row entry is not loaded yet", async () => {
    const fetchEntry = vi.fn(async (id: number) => (id === 7 ? fullEntry : null));
    const ctx: HistoryRowActionCtx = {
      surface: "history-row",
      summary,
      entries: [summary],
      fetchEntry,
      selectHistoryEntry: () => undefined,
      openTab: () => undefined,
    };
    await expect(resolveHistoryEntry(ctx)).resolves.toBe(fullEntry);
    expect(fetchEntry).toHaveBeenCalledWith(7);
  });
});
