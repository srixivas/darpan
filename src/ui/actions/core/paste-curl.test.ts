import { describe, expect, it, vi } from "vitest";
import type { RepeaterActionCtx } from "../context";
import { pasteCurlAction } from "./paste-curl";

describe("pasteCurlAction", () => {
  it("is enabled on repeater surface (even with no open tab) and invokes onOpenPasteCurl", () => {
    const onOpenPasteCurl = vi.fn();
    const ctx: RepeaterActionCtx = {
      surface: "repeater",
      sending: false,
      online: true,
      scheme: "https",
      onOpenPasteCurl,
    };
    expect(pasteCurlAction.enabled(ctx)).toEqual({ ok: true });
    pasteCurlAction.run(ctx);
    expect(onOpenPasteCurl).toHaveBeenCalledOnce();
  });
});
