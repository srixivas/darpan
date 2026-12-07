import { describe, expect, it, vi } from "vitest";
import * as repeaterStore from "../../state/repeater-store";
import type { RepeaterActionCtx } from "../context";
import { resolveActionLabel, resolveActionTitle } from "../types";
import { repeaterSendAction } from "./repeater-send";

const tab: repeaterStore.RepeaterTab = {
  id: "t1",
  name: "GET /",
  raw: "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n",
  followRedirects: false,
  history: [],
  cursor: -1,
};

describe("repeaterSendAction", () => {
  it("switches label while sending, explains offline/sending states, and runs sendActive", () => {
    const ready: RepeaterActionCtx = {
      surface: "repeater",
      tab,
      sending: false,
      online: true,
      scheme: "https",
      onOpenPasteCurl: () => undefined,
    };
    expect(repeaterSendAction.enabled(ready)).toEqual({ ok: true });
    expect(resolveActionLabel(repeaterSendAction, ready)).toBe("Send");
    expect(resolveActionTitle(repeaterSendAction, ready, true)).toBe("Send request (⌘↵)");

    const sending: RepeaterActionCtx = { ...ready, sending: true };
    expect(resolveActionLabel(repeaterSendAction, sending)).toBe("Sending…");
    expect(repeaterSendAction.enabled(sending)).toEqual({
      ok: false,
      reason: "Request is currently sending",
    });

    const offline: RepeaterActionCtx = { ...ready, online: false };
    expect(repeaterSendAction.enabled(offline)).toEqual({
      ok: false,
      reason: "Disconnected from background",
    });

    const spy = vi.spyOn(repeaterStore, "sendActive").mockReturnValue(true);
    repeaterSendAction.run(ready);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });
});
