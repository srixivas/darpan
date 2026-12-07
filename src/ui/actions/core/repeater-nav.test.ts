import { describe, expect, it, vi } from "vitest";
import * as repeaterStore from "../../state/repeater-store";
import type { RepeaterActionCtx } from "../context";
import { repeaterBackAction, repeaterForwardAction } from "./repeater-nav";

const entry = {
  raw: "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n",
  result: {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [],
    timings: { sentAt: 1, ms: 5 },
    size: 0,
    warnings: [],
  },
};

function makeCtx(cursor: number, count: number): RepeaterActionCtx {
  return {
    surface: "repeater",
    tab: {
      id: "tab-1",
      name: "GET /",
      raw: entry.raw,
      followRedirects: false,
      history: Array.from({ length: count }, () => entry),
      cursor,
    },
    sending: false,
    online: true,
    scheme: "https",
    onOpenPasteCurl: () => undefined,
  };
}

describe("repeaterBackAction and repeaterForwardAction", () => {
  it("enables back/forward according to cursor position and steps tab history", () => {
    expect(repeaterBackAction.enabled(makeCtx(0, 2)).ok).toBe(false);
    expect(repeaterForwardAction.enabled(makeCtx(0, 2)).ok).toBe(true);

    expect(repeaterBackAction.enabled(makeCtx(1, 2)).ok).toBe(true);
    expect(repeaterForwardAction.enabled(makeCtx(1, 2)).ok).toBe(false);

    const spy = vi.spyOn(repeaterStore, "stepHistory").mockImplementation(() => undefined);
    repeaterBackAction.run(makeCtx(1, 2));
    expect(spy).toHaveBeenCalledWith("tab-1", -1);

    repeaterForwardAction.run(makeCtx(0, 2));
    expect(spy).toHaveBeenCalledWith("tab-1", 1);
    spy.mockRestore();
  });
});
