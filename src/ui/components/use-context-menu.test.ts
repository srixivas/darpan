import { describe, expect, it } from "vitest";
import { isContextMenuKey, shouldIgnoreContextMenu } from "./use-context-menu";

describe("isContextMenuKey", () => {
  it("matches ContextMenu key and Shift+F10", () => {
    expect(isContextMenuKey({ key: "ContextMenu", shiftKey: false })).toBe(true);
    expect(isContextMenuKey({ key: "F10", shiftKey: true })).toBe(true);
  });

  it("ignores plain F10 or modified chords", () => {
    expect(isContextMenuKey({ key: "F10", shiftKey: false })).toBe(false);
    expect(isContextMenuKey({ key: "F10", shiftKey: true, ctrlKey: true })).toBe(false);
    expect(isContextMenuKey({ key: "F10", shiftKey: true, metaKey: true })).toBe(false);
    expect(isContextMenuKey({ key: "ContextMenu", shiftKey: false, altKey: true })).toBe(false);
    expect(isContextMenuKey({ key: "Enter", shiftKey: false })).toBe(false);
  });
});

describe("shouldIgnoreContextMenu", () => {
  const base = {
    isInputField: false,
    inCmSearch: false,
    hasSelection: false,
    defaultPrevented: false,
  };

  it("allows context menu on normal non-selected surface", () => {
    expect(shouldIgnoreContextMenu(base)).toBe(false);
  });

  it("ignores native form inputs, CodeMirror search, active text selections, and handled events", () => {
    expect(shouldIgnoreContextMenu({ ...base, isInputField: true })).toBe(true);
    expect(shouldIgnoreContextMenu({ ...base, inCmSearch: true })).toBe(true);
    expect(shouldIgnoreContextMenu({ ...base, hasSelection: true })).toBe(true);
    expect(shouldIgnoreContextMenu({ ...base, defaultPrevented: true })).toBe(true);
  });
});
