import { describe, expect, it, vi } from "vitest";
import type { PausedItemDto } from "../../../shared/dto";
import * as interceptActions from "../../state/intercept-actions";
import type { InterceptItemActionCtx, PopupQueueActionCtx } from "../context";
import { forwardAction } from "./forward";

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

describe("forwardAction", () => {
  it("is enabled on intercept-item and popup-queue when canAct is true", () => {
    const itemCtx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: pausedReq,
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    const popupCtx: PopupQueueActionCtx = {
      surface: "popup-queue",
      item: pausedReq,
      canAct: false,
    };
    expect(forwardAction.enabled(itemCtx)).toEqual({ ok: true });
    expect(forwardAction.enabled(popupCtx)).toEqual({
      ok: false,
      reason: "No paused item selected",
    });
  });

  it("calls intercept forward(item, false)", () => {
    const spy = vi.spyOn(interceptActions, "forward").mockImplementation(() => undefined);
    const ctx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: pausedReq,
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    forwardAction.run(ctx);
    expect(spy).toHaveBeenCalledWith(pausedReq, false);
    spy.mockRestore();
  });
});
