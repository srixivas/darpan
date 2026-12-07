import { describe, expect, it } from "vitest";
import { ENABLED, createActionRegistry, registerCoreActions } from "../actions";
import { buildShortcutSheetSections } from "./shortcut-sheet-rows";

describe("buildShortcutSheetSections", () => {
  it("generates Global, Intercept, History, and Repeater sections dynamically from registered actions", () => {
    const reg = createActionRegistry();
    registerCoreActions(reg);

    const sections = buildShortcutSheetSections(reg, true);
    expect(sections.map((s) => s.title)).toEqual(["Global", "Intercept", "History", "Repeater"]);

    const global = sections[0];
    expect(global?.rows).toEqual([
      { keys: "⌘K", text: "Open command palette" },
      { keys: "?", text: "Show or hide keyboard shortcuts" },
      { keys: "Shift+F10 / ContextMenu", text: "Open context menu on focused item" },
    ]);

    const intercept = sections[1];
    expect(intercept?.rows.map((r) => r.keys)).toEqual(
      expect.arrayContaining(["⌘↵", "⌘⇧↵", "⌘D", "⌘R", "F", "D", "R", "↑ ↓"]),
    );

    const history = sections[2];
    expect(history?.rows).toEqual(
      expect.arrayContaining([
        { keys: "⌘R", text: "Send selected request to Repeater" },
        { keys: "/", text: "Focus history filter" },
      ]),
    );

    const repeater = sections[3];
    expect(repeater?.rows).toEqual([{ keys: "⌘↵", text: "Send request" }]);
  });

  it("places the active tab section first and formats non-Mac labels", () => {
    const reg = createActionRegistry();
    registerCoreActions(reg);

    const sections = buildShortcutSheetSections(reg, false, "History");
    expect(sections.map((s) => s.title)).toEqual(["History", "Global", "Intercept", "Repeater"]);
    expect(sections[0]?.rows[0]?.keys).toBe("Ctrl+R");
    expect(sections[1]?.rows[0]?.keys).toBe("Ctrl+K");
  });

  it("includes valid plugin shortcuts and excludes conflicting dropped plugin shortcuts", () => {
    const reg = createActionRegistry({ onPluginError: () => undefined });
    registerCoreActions(reg);
    reg.registerAction(
      {
        id: "ext.custom",
        label: "Custom inspect",
        group: "Inspect",
        shortcut: "Mod+U",
        surfaces: ["history-detail"],
        enabled: () => ENABLED,
        run: () => undefined,
      },
      { pluginId: "ext" },
    );
    reg.registerAction(
      {
        id: "ext.conflict",
        label: "Conflict",
        group: "Inspect",
        shortcut: "Mod+W",
        surfaces: ["history-detail"],
        enabled: () => ENABLED,
        run: () => undefined,
      },
      { pluginId: "ext" },
    );

    const history = buildShortcutSheetSections(reg, true).find((s) => s.id === "History");
    expect(history?.rows).toContainEqual({ keys: "⌘U", text: "Custom inspect" });
    expect(history?.rows.some((r) => r.text === "Conflict")).toBe(false);
  });
});
