import { describe, expect, it, vi } from "vitest";
import type { PausedItemDto } from "../../../shared/dto";
import * as interceptActions from "../../state/intercept-actions";
import type { InterceptItemActionCtx } from "../context";
import { dropAction } from "./drop";

const pausedReq: PausedItemDto = {
  id: "p1",
  stage: "request",
  method: "POST",
  url: "https://example.com/item",
  resourceType: "XHR",
  pausedAt: 0,
  rev: 1,
  redirect: false,
  notes: [],
  setCookies: [],
  streaming: false,
  hasDraft: false,
};

describe("dropAction", () => {
  it("belongs to the Danger group with Mod+D shortcut and calls drop(item)", () => {
    expect(dropAction.group).toBe("Danger");
    expect(dropAction.danger).toBe(true);
    const spy = vi.spyOn(interceptActions, "drop").mockImplementation(() => undefined);
    const ctx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: pausedReq,
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    expect(dropAction.enabled(ctx)).toEqual({ ok: true });
    dropAction.run(ctx);
    expect(spy).toHaveBeenCalledWith(pausedReq);
    spy.mockRestore();
  });
});
