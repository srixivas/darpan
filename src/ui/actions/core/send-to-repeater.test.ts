import { describe, expect, it, vi } from "vitest";
import type { HistoryEntryDto, HistorySummaryDto, PausedItemDto } from "../../../shared/dto";
import * as repeaterStore from "../../state/repeater-store";
import * as sendEntry from "../../state/send-entry";
import type {
  HistoryDetailActionCtx,
  HistoryRowActionCtx,
  InterceptItemActionCtx,
} from "../context";
import { sendToRepeaterAction } from "./send-to-repeater";

const summary: HistorySummaryDto = {
  id: 11,
  requestId: "r11",
  contextType: "page",
  resourceType: "XHR",
  startedAt: 10,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  method: "POST",
  url: "http://example.com/submit",
  status: 200,
};

const entry: HistoryEntryDto = {
  id: 11,
  requestId: "r11",
  contextType: "page",
  resourceType: "XHR",
  startedAt: 10,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  request: {
    method: "POST",
    url: "http://example.com/submit",
    httpVersion: "HTTP/1.1",
    headers: [{ name: "Host", value: "example.com" }],
  },
};

const paused: PausedItemDto = {
  id: "i1",
  stage: "request",
  method: "POST",
  url: "http://example.com/submit",
  resourceType: "XHR",
  pausedAt: 0,
  rev: 1,
  redirect: false,
  notes: [],
  setCookies: [],
  streaming: false,
  hasDraft: false,
};

describe("sendToRepeaterAction", () => {
  it("disables for response-stage or still-loading intercept items with clear reasons", () => {
    const respCtx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: { ...paused, stage: "response", status: 200 },
      raw: "HTTP/1.1 200 OK\r\n\r\n",
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    expect(sendToRepeaterAction.enabled(respCtx)).toEqual({
      ok: false,
      reason: "Only requests can be sent to Repeater",
    });

    const loadingCtx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: paused,
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    expect(sendToRepeaterAction.enabled(loadingCtx)).toEqual({
      ok: false,
      reason: "Request is still loading",
    });
  });

  it("sends from history-detail, async history-row, and loaded intercept-item", async () => {
    const entrySpy = vi
      .spyOn(sendEntry, "sendEntryToRepeater")
      .mockImplementation(() => ({}) as repeaterStore.RepeaterTab);
    const rawSpy = vi
      .spyOn(repeaterStore, "sendToRepeater")
      .mockImplementation(() => ({}) as repeaterStore.RepeaterTab);

    const detailCtx: HistoryDetailActionCtx = {
      surface: "history-detail",
      entry,
      entries: [summary],
      fetchEntry: async () => null,
      selectHistoryEntry: () => undefined,
      openTab: () => undefined,
    };
    await sendToRepeaterAction.run(detailCtx);
    expect(entrySpy).toHaveBeenCalledWith(entry);

    const fetchEntry = vi.fn(async () => entry);
    const rowCtx: HistoryRowActionCtx = {
      surface: "history-row",
      summary,
      entries: [summary],
      fetchEntry,
      selectHistoryEntry: () => undefined,
      openTab: () => undefined,
    };
    await sendToRepeaterAction.run(rowCtx);
    expect(fetchEntry).toHaveBeenCalledWith(11);
    expect(entrySpy).toHaveBeenCalledTimes(2);

    const itemCtx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: paused,
      raw: "POST /submit HTTP/1.1\r\nHost: example.com\r\n\r\n",
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    await sendToRepeaterAction.run(itemCtx);
    expect(rawSpy).toHaveBeenCalledWith(
      "POST /submit HTTP/1.1\r\nHost: example.com\r\n\r\n",
      "POST /submit",
      { scheme: "http" },
    );

    entrySpy.mockRestore();
    rawSpy.mockRestore();
  });
});
