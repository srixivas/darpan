import { describe, expect, it, vi } from "vitest";
import type { HistoryEntryDto, PausedItemDto } from "../../../shared/dto";
import type { HistoryDetailActionCtx, InterceptItemActionCtx, RepeaterActionCtx } from "../context";
import { copyLlmAction } from "./copy-llm";

const entry: HistoryEntryDto = {
  id: 2,
  requestId: "r2",
  contextType: "page",
  resourceType: "XHR",
  startedAt: 1,
  durationMs: 42,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  request: {
    method: "POST",
    url: "https://example.com/login",
    httpVersion: "HTTP/1.1",
    headers: [],
  },
  response: {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [],
  },
};

const pausedResp: PausedItemDto = {
  id: "p2",
  stage: "response",
  method: "GET",
  url: "https://example.com/",
  resourceType: "XHR",
  pausedAt: 0,
  status: 200,
  rev: 1,
  redirect: false,
  notes: [],
  setCookies: [],
  streaming: false,
  hasDraft: false,
};

describe("copyLlmAction", () => {
  it("disables on response-stage intercept items with a clear reason", () => {
    const ctx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: pausedResp,
      raw: "HTTP/1.1 200 OK\r\n\r\n",
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    expect(copyLlmAction.enabled(ctx)).toEqual({
      ok: false,
      reason: "Only requests can be copied for LLM",
    });
  });

  it("opens LlmDialog with the exchange on history-detail and surfaces parse errors on malformed raw", async () => {
    const onOpenLlmDialog = vi.fn();
    const onCopyLlmError = vi.fn();
    const detailCtx: HistoryDetailActionCtx = {
      surface: "history-detail",
      entry,
      entries: [],
      fetchEntry: async () => null,
      selectHistoryEntry: () => undefined,
      openTab: () => undefined,
      onOpenLlmDialog,
      onCopyLlmError,
    };

    await copyLlmAction.run(detailCtx);
    expect(onOpenLlmDialog).toHaveBeenCalledOnce();
    expect(onOpenLlmDialog.mock.calls[0]?.[0]?.exchanges[0]?.durationMs).toBe(42);
    expect(onCopyLlmError).not.toHaveBeenCalled();

    const badRepCtx: RepeaterActionCtx = {
      surface: "repeater",
      tab: {
        id: "t1",
        name: "Bad",
        raw: "",
        followRedirects: false,
        history: [],
        cursor: -1,
      },
      sending: false,
      online: true,
      scheme: "https",
      onOpenPasteCurl: () => undefined,
      onOpenLlmDialog,
      onCopyLlmError,
    };
    await copyLlmAction.run(badRepCtx);
    expect(onCopyLlmError).toHaveBeenCalledWith(expect.stringMatching(/^Cannot copy:/));
  });
});
