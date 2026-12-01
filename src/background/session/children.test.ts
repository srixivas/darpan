import { describe, expect, it, vi } from "vitest";
import type { Cdp } from "./cdp";
import { relistChildren } from "./children";

describe("relistChildren", () => {
  it("switches root auto-attach off and on again, in order", async () => {
    const send = vi.fn(() => Promise.resolve({}));
    await relistChildren({ send } as unknown as Pick<Cdp, "send">, 4);
    expect(send.mock.calls).toEqual([
      [
        { tabId: 4 },
        "Target.setAutoAttach",
        { autoAttach: false, waitForDebuggerOnStart: true, flatten: true },
      ],
      [
        { tabId: 4 },
        "Target.setAutoAttach",
        { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
      ],
    ]);
  });
});
