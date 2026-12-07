import { describe, expect, it, vi } from "vitest";
import type { PausedItemDto } from "../../../shared/dto";
import * as interceptActions from "../../state/intercept-actions";
import type { InterceptItemActionCtx } from "../context";
import { resolveActionTitle } from "../types";
import { forwardInterceptAction } from "./forward-intercept";

const pausedReq: PausedItemDto = {
  id: "p1",
  stage: "request",
  method: "GET",
  url: "https://example.com/",
  resourceType: "XHR",
  pausedAt: 0,
  rev: 1,
  redirect: false,
  notes: [],
  setCookies: [],
  streaming: false,
  hasDraft: false,
};

describe("forwardInterceptAction", () => {
  it("explains when response interception is Off and enables when Marked/All", () => {
    const offCtx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: pausedReq,
      canAct: true,
      interceptResponse: false,
      responsesOff: true,
    };
    expect(forwardInterceptAction.enabled(offCtx)).toEqual({
      ok: false,
      reason: "Response interception is Off; choose Marked only or All",
    });
    expect(resolveActionTitle(forwardInterceptAction, offCtx, true)).toBe(
      "Response interception is Off; choose Marked only or All",
    );

    const onCtx: InterceptItemActionCtx = { ...offCtx, responsesOff: false };
    expect(forwardInterceptAction.enabled(onCtx)).toEqual({ ok: true });
    expect(resolveActionTitle(forwardInterceptAction, onCtx, false)).toBe(
      "Forward, then pause the response to edit it (Ctrl+Shift+Enter)",
    );
  });

  it("disables on response-stage items and calls forward(item, true) when run", () => {
    const respCtx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: { ...pausedReq, stage: "response", status: 200 },
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    expect(forwardInterceptAction.enabled(respCtx).ok).toBe(false);

    const spy = vi.spyOn(interceptActions, "forward").mockImplementation(() => undefined);
    forwardInterceptAction.run({
      surface: "intercept-item",
      item: pausedReq,
      canAct: true,
      interceptResponse: true,
      responsesOff: false,
    });
    expect(spy).toHaveBeenCalledWith(pausedReq, true);
    spy.mockRestore();
  });
});
