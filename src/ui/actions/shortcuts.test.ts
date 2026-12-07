import { describe, expect, it } from "vitest";
import { CORE_ACTIONS } from "./core";
import { createActionRegistry } from "./registry";
import {
  GLOBAL_APP_SHORTCUTS,
  MODAL_OVERLAY_SELECTOR,
  RESERVED_BROWSER_SHORTCUTS,
  ariaShortcut,
  checkShortcutConflicts,
  isOverlayBlocked,
  isReservedBrowserShortcut,
  normalizeShortcutChord,
  shortcutLabel,
  shortcutRows,
  validatePluginShortcut,
} from "./shortcuts";
import { ENABLED, type ActionDef } from "./types";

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

function stubAction(overrides: Partial<ActionDef> & Pick<ActionDef, "id">): ActionDef {
  return {
    label: overrides.id,
    group: "Inspect",
    surfaces: ["history-detail"],
    enabled: () => ENABLED,
    run: () => undefined,
    ...overrides,
  };
}

describe("reserved-shortcut conflict policy", () => {
  it("exports the documented browser-reserved shortcuts and excludes Mod+R and Mod+D", () => {
    expect(RESERVED_BROWSER_SHORTCUTS).toEqual([
      "Mod+T",
      "Mod+W",
      "Mod+N",
      "Mod+L",
      "Mod+F",
      "Mod+P",
      "Mod+S",
      "Mod+H",
      "Mod+J",
      "Mod+Shift+I",
      "F5",
    ]);
    expect(GLOBAL_APP_SHORTCUTS).toEqual(["?", "Mod+K"]);
    expect(isReservedBrowserShortcut("Mod+T")).toBe(true);
    expect(isReservedBrowserShortcut("Mod+t")).toBe(true);
    expect(isReservedBrowserShortcut("Mod+Shift+i")).toBe(true);
    expect(isReservedBrowserShortcut("f5")).toBe(true);
    expect(isReservedBrowserShortcut("Mod+R")).toBe(false);
    expect(isReservedBrowserShortcut("Mod+D")).toBe(false);
    expect(isReservedBrowserShortcut("Mod+Enter")).toBe(false);
    expect(normalizeShortcutChord("mod+shift+enter")).toBe("Mod+Shift+Enter");
  });

  it("verifies no registered core action collides with reserved shortcuts or another core action on the same surface", () => {
    expect(checkShortcutConflicts(CORE_ACTIONS)).toEqual([]);
  });

  it("detects reserved shortcut collisions and same-surface duplicates while allowing different surfaces", () => {
    const conflicts = checkShortcutConflicts([
      stubAction({ id: "a", shortcut: "Mod+W", surfaces: ["history-detail"] }),
      stubAction({ id: "b", shortcut: "Mod+E", surfaces: ["history-detail"] }),
      stubAction({ id: "c", shortcut: "Mod+e", surfaces: ["history-detail", "repeater"] }),
      stubAction({ id: "d", shortcut: "Mod+E", surfaces: ["header"] }),
    ]);

    expect(conflicts).toEqual([
      { kind: "reserved", actionId: "a", chord: "Mod+W" },
      {
        kind: "duplicate",
        actionId: "c",
        existingActionId: "b",
        surface: "history-detail",
        chord: "Mod+E",
      },
    ]);
  });

  it("blocks plugin shortcuts that collide with reserved browser, global app, or core shortcuts", () => {
    const existing = [
      stubAction({
        id: "core.send",
        shortcut: { chord: "Mod+R", listKey: "F" },
        surfaces: ["intercept-item"],
      }),
    ];

    expect(
      validatePluginShortcut(
        stubAction({ id: "p.reserved", shortcut: "Mod+T", surfaces: ["intercept-item"] }),
        existing,
      ).ok,
    ).toBe(false);

    expect(
      validatePluginShortcut(
        stubAction({ id: "p.palette", shortcut: "Mod+K", surfaces: ["history-detail"] }),
        existing,
      ).ok,
    ).toBe(false);

    expect(
      validatePluginShortcut(
        stubAction({ id: "p.help", shortcut: "?", surfaces: ["history-detail"] }),
        existing,
      ).ok,
    ).toBe(false);

    expect(
      validatePluginShortcut(
        stubAction({ id: "p.core-clash", shortcut: "Mod+R", surfaces: ["intercept-item"] }),
        existing,
      ).ok,
    ).toBe(false);

    expect(
      validatePluginShortcut(
        stubAction({
          id: "p.list-clash",
          shortcut: { chord: "Mod+U", listKey: "F" },
          surfaces: ["intercept-item"],
        }),
        existing,
      ).ok,
    ).toBe(false);

    expect(
      validatePluginShortcut(
        stubAction({ id: "p.safe", shortcut: "Mod+U", surfaces: ["intercept-item"] }),
        existing,
      ),
    ).toEqual({ ok: true });
  });

  it("drops conflicting plugin shortcuts in the registry without breaking the plugin action", () => {
    const errors: string[] = [];
    const reg = createActionRegistry({
      onPluginError: (pluginId, err) =>
        errors.push(`${pluginId}:${err instanceof Error ? err.message : String(err)}`),
    });
    reg.registerAction(
      stubAction({ id: "core.drop", shortcut: "Mod+D", surfaces: ["intercept-item"] }),
      { core: true },
    );

    reg.registerAction(
      stubAction({ id: "ext.hijack-core", shortcut: "Mod+D", surfaces: ["intercept-item"] }),
      { pluginId: "ext" },
    );
    reg.registerAction(
      stubAction({ id: "ext.hijack-browser", shortcut: "Mod+W", surfaces: ["history-detail"] }),
      { pluginId: "ext" },
    );
    reg.registerAction(
      stubAction({ id: "ext.valid", shortcut: "Mod+U", surfaces: ["history-detail"] }),
      { pluginId: "ext" },
    );

    expect(reg.getAction("ext.hijack-core")?.shortcut).toBeUndefined();
    expect(reg.getAction("ext.hijack-browser")?.shortcut).toBeUndefined();
    expect(reg.getAction("ext.valid")?.shortcut).toBe("Mod+U");
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/ext:Shortcut "Mod\+D" conflicts with "core\.drop"/);
    expect(errors[1]).toMatch(/ext:Shortcut "Mod\+W" is reserved by the browser/);
  });
});
