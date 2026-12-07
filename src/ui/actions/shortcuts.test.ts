import { describe, expect, it } from "vitest";
import {
  MODAL_OVERLAY_SELECTOR,
  ariaShortcut,
  isOverlayBlocked,
  shortcutLabel,
  shortcutRows,
} from "./shortcuts";

describe("actions/shortcuts single source of truth", () => {
  it("derives shortcut labels and aria-keyshortcuts from the core action specs", () => {
    expect(shortcutLabel("forward", true)).toBe("⌘↵");
    expect(shortcutLabel("forwardIntercept", true)).toBe("⌘⇧↵");
    expect(shortcutLabel("drop", true)).toBe("⌘D");
    expect(shortcutLabel("sendToRepeater", true)).toBe("⌘R");

    expect(shortcutLabel("forward", false)).toBe("Ctrl+Enter");
    expect(shortcutLabel("forwardIntercept", false)).toBe("Ctrl+Shift+Enter");
    expect(shortcutLabel("drop", false)).toBe("Ctrl+D");
    expect(shortcutLabel("sendToRepeater", false)).toBe("Ctrl+R");

    expect(ariaShortcut("forward", true)).toBe("Meta+Enter");
    expect(ariaShortcut("forwardIntercept", false)).toBe("Control+Shift+Enter");
    expect(ariaShortcut("drop", true)).toBe("Meta+D");
    expect(ariaShortcut("sendToRepeater", false)).toBe("Control+R");
  });

  it("builds shortcut sheet rows from action definitions plus navigation/help rows", () => {
    expect(shortcutRows(true)).toEqual([
      { keys: "⌘↵", text: "Forward the selected item" },
      { keys: "⌘⇧↵", text: "Forward and intercept its response" },
      { keys: "⌘D", text: "Drop the selected item" },
      { keys: "⌘R", text: "Send selected request to Repeater" },
      { keys: "F", text: "Forward (queue list focused)" },
      { keys: "D", text: "Drop (queue list focused)" },
      { keys: "R", text: "Forward and intercept response (queue list focused)" },
      { keys: "↑ ↓", text: "Move through the queue" },
      { keys: "?", text: "Show or hide this list" },
    ]);
  });

  it("checks modal backdrop, convert result, convert menu, and action menus in the overlay blocker guard", () => {
    expect(MODAL_OVERLAY_SELECTOR).toBe(
      ".modal-backdrop, .convert-result, .convert-menu, .action-menu, .action-overflow-menu",
    );
    const withMenu = {
      querySelector: (sel: string) => (sel === MODAL_OVERLAY_SELECTOR ? ({} as Element) : null),
    };
    const clear = { querySelector: () => null };
    expect(isOverlayBlocked(withMenu)).toBe(true);
    expect(isOverlayBlocked(clear)).toBe(false);
  });
});
