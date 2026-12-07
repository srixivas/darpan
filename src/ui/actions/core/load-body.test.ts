import { describe, expect, it, vi } from "vitest";
import {
  COMPRESSED_NOT_LOADED,
  SIZE_UNKNOWN_REASON,
  tooLargeReason,
} from "../../../shared/lazy-body";
import * as bgClient from "../../state/bg-client";
import type { HistoryDetailActionCtx, InterceptItemActionCtx } from "../context";
import { resolveActionLabel } from "../types";
import { loadBodyAction } from "./load-body";

describe("loadBodyAction", () => {
  it("enables on compressed paused items and sends intercept.loadBody", () => {
    const sendSpy = vi.spyOn(bgClient, "send").mockReturnValue(true);
    const ctx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: {
        id: "c1",
        stage: "response",
        method: "GET",
        url: "https://example.com/",
        resourceType: "XHR",
        pausedAt: 0,
        status: 200,
        rev: 1,
        bodyUnavailable: COMPRESSED_NOT_LOADED,
        redirect: false,
        notes: [],
        setCookies: [],
        streaming: false,
        hasDraft: false,
      },
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    expect(loadBodyAction.enabled(ctx)).toEqual({ ok: true });
    expect(resolveActionLabel(loadBodyAction, ctx)).toBe("Load body");
    loadBodyAction.run(ctx);
    expect(sendSpy).toHaveBeenCalledWith({ type: "intercept.loadBody", id: "c1" });
    sendSpy.mockRestore();
  });

  it("adapts History label between unknown size and oversized loadable bodies, and sends history.loadBody", () => {
    const sendSpy = vi.spyOn(bgClient, "send").mockReturnValue(true);
    const makeCtx = (unavailable?: string): HistoryDetailActionCtx => ({
      surface: "history-detail",
      entry: {
        id: 9,
        requestId: "r9",
        contextType: "page",
        resourceType: "XHR",
        startedAt: 0,
        state: "complete",
        flags: {
          preflight: false,
          fromCache: false,
          redirected: false,
          requestBodyIncomplete: false,
        },
        request: {
          method: "GET",
          url: "https://example.com/",
          httpVersion: "HTTP/1.1",
          headers: [],
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "HTTP/1.1",
          headers: [],
          body: { base64: "", ...(unavailable !== undefined ? { unavailable } : {}) },
        },
      },
      entries: [],
      fetchEntry: async () => null,
      selectHistoryEntry: () => undefined,
      openTab: () => undefined,
    });

    const unknownCtx = makeCtx(SIZE_UNKNOWN_REASON);
    expect(loadBodyAction.enabled(unknownCtx)).toEqual({ ok: true });
    expect(resolveActionLabel(loadBodyAction, unknownCtx)).toBe("Load body (size unknown)");

    const largeCtx = makeCtx(tooLargeReason(1024 * 1024));
    expect(loadBodyAction.enabled(largeCtx)).toEqual({ ok: true });
    expect(resolveActionLabel(loadBodyAction, largeCtx)).toBe("Load anyway");

    const presentCtx = makeCtx();
    expect(loadBodyAction.enabled(presentCtx).ok).toBe(false);

    loadBodyAction.run(unknownCtx);
    expect(sendSpy).toHaveBeenCalledWith({ type: "history.loadBody", id: 9 });
    sendSpy.mockRestore();
  });
});
