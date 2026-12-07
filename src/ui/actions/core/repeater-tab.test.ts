import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  activeRepeaterTabId,
  newTab,
  repeaterTabs,
  type RepeaterTab,
} from "../../state/repeater-store";
import {
  repeaterTabCloseAction,
  repeaterTabDuplicateAction,
  repeaterTabRenameAction,
  repeaterTabSendAction,
} from "./repeater-tab";

describe("repeater-tab core actions", () => {
  let tab: RepeaterTab;

  beforeEach(() => {
    repeaterTabs.value = [];
    activeRepeaterTabId.value = null;
    tab = newTab({ name: "GET /one", raw: "GET /one HTTP/1.1\r\nHost: example.com\r\n\r\n" });
  });

  it("duplicates the targeted tab without altering the original", () => {
    expect(repeaterTabDuplicateAction.enabled({ surface: "repeater-tab", tab }).ok).toBe(true);
    void repeaterTabDuplicateAction.run({ surface: "repeater-tab", tab });
    expect(repeaterTabs.value).toHaveLength(2);
    expect(repeaterTabs.value[1]?.name).toBe("GET /one (copy)");
    expect(repeaterTabs.value[1]?.raw).toBe(tab.raw);
  });

  it("invokes onRename when provided and disables otherwise", () => {
    expect(repeaterTabRenameAction.enabled({ surface: "repeater-tab", tab }).ok).toBe(false);
    const onRename = vi.fn();
    const ctx = { surface: "repeater-tab" as const, tab, onRename };
    expect(repeaterTabRenameAction.enabled(ctx).ok).toBe(true);
    void repeaterTabRenameAction.run(ctx);
    expect(onRename).toHaveBeenCalledWith(tab);
  });

  it("closes the targeted tab", () => {
    expect(repeaterTabCloseAction.enabled({ surface: "repeater-tab", tab }).ok).toBe(true);
    void repeaterTabCloseAction.run({ surface: "repeater-tab", tab });
    expect(repeaterTabs.value).toHaveLength(0);
  });

  it("reports disabled reasons for send when offline or sending", () => {
    expect(
      repeaterTabSendAction.enabled({
        surface: "repeater-tab",
        tab,
        online: false,
        sending: false,
      }),
    ).toEqual({ ok: false, reason: "Disconnected from background" });
    expect(
      repeaterTabSendAction.enabled({ surface: "repeater-tab", tab, online: true, sending: true }),
    ).toEqual({ ok: false, reason: "Request is currently sending" });
    expect(
      repeaterTabSendAction.enabled({ surface: "repeater-tab", tab, online: true, sending: false }),
    ).toEqual({ ok: true });
  });
});
