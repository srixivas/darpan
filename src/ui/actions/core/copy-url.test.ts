import { describe, expect, it, vi } from "vitest";
import type { HistoryEntryDto, HistorySummaryDto, PausedItemDto } from "../../../shared/dto";
import * as clipboard from "../../components/clipboard";
import { copyUrlAction } from "./copy-url";

const SUMMARY: HistorySummaryDto = {
  id: 7,
  requestId: "r7",
  method: "GET",
  url: "https://example.com/api/items?a=1",
  resourceType: "Fetch",
  startedAt: 1,
  state: "complete",
  status: 200,
  contextType: "page",
  flags: {
    preflight: false,
    fromCache: false,
    redirected: false,
    requestBodyIncomplete: false,
    intercepted: false,
    edited: false,
    responseEdited: false,
  },
};

const ENTRY: HistoryEntryDto = {
  ...SUMMARY,
  request: {
    method: "GET",
    url: SUMMARY.url,
    httpVersion: "HTTP/1.1",
    headers: [],
  },
};

const PAUSED: PausedItemDto = {
  id: "p1",
  rev: 1,
  stage: "request",
  method: "POST",
  url: "https://example.com/submit",
  resourceType: "Fetch",
  pausedAt: 1,
  notes: [],
  setCookies: [],
  streaming: false,
  redirect: false,
  hasDraft: false,
};

describe("copyUrlAction", () => {
  it("copies URL from history-row, history-detail, intercept-item, and popup-recent", async () => {
    const spy = vi.spyOn(clipboard, "copyText").mockResolvedValue(true);
    try {
      await copyUrlAction.run({
        surface: "history-row",
        summary: SUMMARY,
        entries: [SUMMARY],
        fetchEntry: async () => ENTRY,
        selectHistoryEntry: () => undefined,
        openTab: () => undefined,
      });
      await copyUrlAction.run({
        surface: "history-detail",
        entry: ENTRY,
        entries: [SUMMARY],
        fetchEntry: async () => ENTRY,
        selectHistoryEntry: () => undefined,
        openTab: () => undefined,
      });
      await copyUrlAction.run({
        surface: "intercept-item",
        item: PAUSED,
        canAct: true,
        interceptResponse: false,
        responsesOff: false,
      });
      await copyUrlAction.run({
        surface: "popup-recent",
        summary: SUMMARY,
      });
      expect(spy).toHaveBeenNthCalledWith(1, "https://example.com/api/items?a=1");
      expect(spy).toHaveBeenNthCalledWith(2, "https://example.com/api/items?a=1");
      expect(spy).toHaveBeenNthCalledWith(3, "https://example.com/submit");
      expect(spy).toHaveBeenNthCalledWith(4, "https://example.com/api/items?a=1");
    } finally {
      spy.mockRestore();
    }
  });

  it("is disabled on unsupported surfaces", () => {
    const res = copyUrlAction.enabled({ surface: "header", hostSurface: "dashboard" });
    expect(res.ok).toBe(false);
  });
});
