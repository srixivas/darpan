import { describe, expect, it } from "vitest";
import { decideGlobalOverlayKey, type GlobalKeyContext, type GlobalKeyInfo } from "./overlay-state";

const key = (over: Partial<GlobalKeyInfo>): GlobalKeyInfo => ({
  key: "",
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  repeat: false,
  isComposing: false,
  ...over,
});

const clear: GlobalKeyContext = {
  inEditable: false,
  blocked: false,
  sheetOpen: false,
  paletteOpen: false,
};

describe("decideGlobalOverlayKey", () => {
  it("opens Command Palette on Cmd+K (Mac) and Ctrl+K (non-Mac)", () => {
    expect(decideGlobalOverlayKey(key({ key: "k", metaKey: true }), clear, true)).toBe("palette");
    expect(decideGlobalOverlayKey(key({ key: "K", metaKey: true }), clear, true)).toBe("palette");
    expect(decideGlobalOverlayKey(key({ key: "k", ctrlKey: true }), clear, true)).toBeNull();
    expect(decideGlobalOverlayKey(key({ key: "k", ctrlKey: true }), clear, false)).toBe("palette");
    expect(decideGlobalOverlayKey(key({ key: "k", metaKey: true }), clear, false)).toBeNull();
  });

  it("opens Shortcut Sheet on ? outside editable fields and modals", () => {
    expect(decideGlobalOverlayKey(key({ key: "?", shiftKey: true }), clear, true)).toBe("help");
    expect(
      decideGlobalOverlayKey(
        key({ key: "?", shiftKey: true }),
        { ...clear, inEditable: true },
        true,
      ),
    ).toBeNull();
    expect(
      decideGlobalOverlayKey(key({ key: "?", shiftKey: true }), { ...clear, blocked: true }, true),
    ).toBeNull();
    expect(
      decideGlobalOverlayKey(
        key({ key: "?", shiftKey: true }),
        { ...clear, paletteOpen: true },
        true,
      ),
    ).toBeNull();
  });

  it("ignores Mod+K inside editable fields or behind open modals, but toggles when palette is open", () => {
    expect(
      decideGlobalOverlayKey(
        key({ key: "k", metaKey: true }),
        { ...clear, inEditable: true },
        true,
      ),
    ).toBeNull();
    expect(
      decideGlobalOverlayKey(key({ key: "k", metaKey: true }), { ...clear, blocked: true }, true),
    ).toBeNull();
    expect(
      decideGlobalOverlayKey(key({ key: "k", metaKey: true }), { ...clear, sheetOpen: true }, true),
    ).toBeNull();
    expect(
      decideGlobalOverlayKey(
        key({ key: "k", metaKey: true }),
        { ...clear, inEditable: true, paletteOpen: true },
        true,
      ),
    ).toBe("palette");
  });

  it("ignores repeat, composing, alt, and shift+Mod+K", () => {
    expect(
      decideGlobalOverlayKey(key({ key: "k", metaKey: true, repeat: true }), clear, true),
    ).toBeNull();
    expect(
      decideGlobalOverlayKey(key({ key: "k", metaKey: true, isComposing: true }), clear, true),
    ).toBeNull();
    expect(
      decideGlobalOverlayKey(key({ key: "k", metaKey: true, altKey: true }), clear, true),
    ).toBeNull();
    expect(
      decideGlobalOverlayKey(key({ key: "k", metaKey: true, shiftKey: true }), clear, true),
    ).toBeNull();
  });
});
