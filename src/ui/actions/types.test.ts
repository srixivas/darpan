import { describe, expect, it } from "vitest";
import {
  ACTION_GROUPS,
  ACTION_SURFACES,
  ENABLED,
  GROUP_ORDER,
  disabledBecause,
  formatAriaShortcut,
  formatShortcutLabel,
  isMacPlatform,
  resolveActionLabel,
  resolveActionTitle,
  type ActionDef,
} from "./types";

describe("ActionGroup ordering", () => {
  it("orders Send, Copy, Inspect, Edit, Danger with Danger last", () => {
    expect(ACTION_GROUPS).toEqual(["Send", "Copy", "Inspect", "Edit", "Danger"]);
    const ranks = ACTION_GROUPS.map((g) => GROUP_ORDER[g]);
    expect(ranks).toEqual([0, 1, 2, 3, 4]);
    expect(GROUP_ORDER.Danger).toBeGreaterThan(GROUP_ORDER.Edit);
  });

  it("declares all nine UI action surfaces", () => {
    expect(ACTION_SURFACES).toEqual([
      "history-detail",
      "history-row",
      "intercept-item",
      "intercept-queue",
      "repeater",
      "repeater-tab",
      "popup-queue",
      "popup-recent",
      "header",
    ]);
  });
});

describe("ShortcutSpec formatting", () => {
  it("detects Apple platforms", () => {
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("iPad")).toBe(true);
    expect(isMacPlatform("Linux x86_64")).toBe(false);
    expect(isMacPlatform("Win32")).toBe(false);
  });

  it("formats Mac symbols vs Windows/Linux Ctrl+ chords", () => {
    expect(formatShortcutLabel("Mod+Enter", true)).toBe("⌘↵");
    expect(formatShortcutLabel("Mod+Enter", false)).toBe("Ctrl+Enter");
    expect(formatShortcutLabel("Mod+Shift+Enter", true)).toBe("⌘⇧↵");
    expect(formatShortcutLabel("Mod+Shift+Enter", false)).toBe("Ctrl+Shift+Enter");
    expect(formatShortcutLabel("Mod+D", true)).toBe("⌘D");
    expect(formatShortcutLabel("Mod+D", false)).toBe("Ctrl+D");
    expect(formatShortcutLabel("Mod+R", true)).toBe("⌘R");
    expect(formatShortcutLabel("Mod+R", false)).toBe("Ctrl+R");
    expect(formatShortcutLabel({ chord: "Mod+Enter", listKey: "F" }, true)).toBe("⌘↵");
    expect(formatShortcutLabel("F", false)).toBe("F");
  });

  it("formats WAI-ARIA aria-keyshortcuts strings", () => {
    expect(formatAriaShortcut("Mod+Enter", true)).toBe("Meta+Enter");
    expect(formatAriaShortcut("Mod+Enter", false)).toBe("Control+Enter");
    expect(formatAriaShortcut("Mod+Shift+Enter", true)).toBe("Meta+Shift+Enter");
    expect(formatAriaShortcut("Mod+Shift+Enter", false)).toBe("Control+Shift+Enter");
    expect(formatAriaShortcut("Mod+D", true)).toBe("Meta+D");
    expect(formatAriaShortcut("Mod+R", false)).toBe("Control+R");
    expect(formatAriaShortcut({ chord: "Mod+D", listKey: "D" }, false)).toBe("Control+D");
  });
});

describe("resolveActionLabel and resolveActionTitle", () => {
  type Ctx = { count: number; ready: boolean };

  const baseDef: ActionDef<Ctx> = {
    id: "demo.send",
    label: (c) => `Send (${c.count})`,
    group: "Send",
    surfaces: ["repeater"],
    shortcut: "Mod+Enter",
    enabled: (c) => (c.ready ? ENABLED : disabledBecause("Nothing ready")),
    run: () => undefined,
  };

  it("evaluates static and dynamic labels", () => {
    expect(resolveActionLabel(baseDef, { count: 3, ready: true })).toBe("Send (3)");
    expect(resolveActionLabel({ label: "Plain" }, { count: 0, ready: false })).toBe("Plain");
  });

  it("returns the disabled reason when disabled and shortcut-annotated title when enabled", () => {
    expect(resolveActionTitle(baseDef, { count: 2, ready: false }, true)).toBe("Nothing ready");
    expect(resolveActionTitle(baseDef, { count: 2, ready: true }, true)).toBe("Send (2) (⌘↵)");
    expect(resolveActionTitle(baseDef, { count: 2, ready: true }, false)).toBe(
      "Send (2) (Ctrl+Enter)",
    );
  });

  it("prefers description over label for enabled tooltip and omits title when neither description nor shortcut is set", () => {
    const withDesc: ActionDef<Ctx> = {
      ...baseDef,
      description: "Send request",
    };
    expect(resolveActionTitle(withDesc, { count: 1, ready: true }, false)).toBe(
      "Send request (Ctrl+Enter)",
    );

    const plain: ActionDef<Ctx> = {
      id: "demo.copy",
      label: "Copy as curl",
      group: "Copy",
      surfaces: ["history-detail"],
      enabled: (c) => (c.ready ? ENABLED : disabledBecause("Only requests can be copied as cURL")),
      run: () => undefined,
    };
    expect(resolveActionTitle(plain, { count: 1, ready: true }, true)).toBeUndefined();
    expect(resolveActionTitle(plain, { count: 1, ready: false }, true)).toBe(
      "Only requests can be copied as cURL",
    );
  });
});
