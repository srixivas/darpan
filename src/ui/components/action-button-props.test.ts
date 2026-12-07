import { describe, expect, it } from "vitest";
import type { PausedItemDto } from "../../shared/dto";
import {
  copyCurlAction,
  dropAction,
  forwardAction,
  forwardAllAction,
  forwardInterceptAction,
  sendToRepeaterAction,
  type InterceptItemActionCtx,
  type InterceptQueueActionCtx,
} from "../actions";
import { computeActionButtonProps } from "./action-button-props";

const pausedReq: PausedItemDto = {
  id: "i1",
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

const itemCtx: InterceptItemActionCtx = {
  surface: "intercept-item",
  item: pausedReq,
  raw: "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n",
  canAct: true,
  interceptResponse: false,
  responsesOff: false,
};

describe("computeActionButtonProps", () => {
  it("derives primary/danger/secondary classes, testId, shortcut badge, aria-keyshortcuts, and title when enabled", () => {
    const fwd = computeActionButtonProps(forwardAction, itemCtx, { isMac: true });
    expect(fwd).toEqual({
      label: "Forward",
      disabled: false,
      title: "Forward (⌘↵)",
      ariaKeyShortcuts: "Meta+Enter",
      shortcutText: "⌘↵",
      className: "primary",
      testId: "forward-button",
    });

    const drp = computeActionButtonProps(dropAction, itemCtx, { isMac: false });
    expect(drp).toEqual({
      label: "Drop",
      disabled: false,
      title: "Drop (Ctrl+D)",
      ariaKeyShortcuts: "Control+D",
      shortcutText: "Ctrl+D",
      className: "danger",
      testId: "drop-button",
    });

    const rep = computeActionButtonProps(sendToRepeaterAction, itemCtx, { isMac: true });
    expect(rep.className).toBe("secondary");
    expect(rep.title).toBe("Send to Repeater (⌘R)");
    expect(rep.ariaKeyShortcuts).toBe("Meta+R");
  });

  it("exposes disabled reason in title and suppresses aria-keyshortcuts when disabled", () => {
    const offCtx: InterceptItemActionCtx = { ...itemCtx, responsesOff: true };
    const fwdInt = computeActionButtonProps(forwardInterceptAction, offCtx, { isMac: true });
    expect(fwdInt.disabled).toBe(true);
    expect(fwdInt.title).toBe("Response interception is Off; choose Marked only or All");
    expect(fwdInt.ariaKeyShortcuts).toBeUndefined();
    expect(fwdInt.shortcutText).toBe("⌘⇧↵");

    const respCtx: InterceptItemActionCtx = {
      ...itemCtx,
      item: { ...pausedReq, stage: "response", status: 200 },
    };
    const copyCurl = computeActionButtonProps(copyCurlAction, respCtx, { isMac: true });
    expect(copyCurl.disabled).toBe(true);
    expect(copyCurl.title).toBe("Only requests can be copied as cURL");
  });

  it("supports plain styling, extra className, testId override, and hiding shortcut badges", () => {
    const popupFwd = computeActionButtonProps(forwardAction, itemCtx, {
      isMac: true,
      plain: true,
      testId: "popup-forward",
    });
    expect(popupFwd.className).toBeUndefined();
    expect(popupFwd.testId).toBe("popup-forward");

    const queueCtx: InterceptQueueActionCtx = {
      surface: "intercept-queue",
      totalCount: 4,
      allIds: () => ["1", "2", "3", "4"],
      selectedIds: [],
      matchingIds: [],
      filterText: "",
    };
    const bulkAll = computeActionButtonProps(forwardAllAction, queueCtx, {
      isMac: false,
      className: "bulk-all",
      showShortcutBadge: false,
    });
    expect(bulkAll.className).toBe("secondary bulk-all");
    expect(bulkAll.label).toBe("Forward all (4)");
    expect(bulkAll.shortcutText).toBeUndefined();
  });
});
