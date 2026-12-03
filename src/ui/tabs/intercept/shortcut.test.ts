import { describe, expect, it, vi } from "vitest";
import {
  QUIET_MS,
  ariaShortcut,
  decide,
  isMacPlatform,
  isQuiet,
  runWhenQuiet,
  shortcutLabel,
  shortcutRows,
  type KeyInfo,
  type KeyContext,
} from "./shortcut";

const key = (over: Partial<KeyInfo>): KeyInfo => ({
  key: "Enter",
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  repeat: false,
  isComposing: false,
  ...over,
});
const panel: KeyContext = {
  isField: false,
  inRawEditor: false,
  inPanel: true,
  isBody: false,
  inList: false,
  blocked: false,
};
const list: KeyContext = { ...panel, inList: true };

describe("isMacPlatform", () => {
  it("recognises Apple platforms", () => {
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("iPhone")).toBe(true);
    expect(isMacPlatform("Win32")).toBe(false);
    expect(isMacPlatform("")).toBe(false);
  });
});

describe("decide", () => {
  it("maps the modifier + Enter to forward and with shift to forward + response", () => {
    expect(decide(key({ ctrlKey: true }), panel, false).action).toBe("forward");
    expect(decide(key({ ctrlKey: true, shiftKey: true }), panel, false).action).toBe(
      "forwardIntercept",
    );
    expect(decide(key({ metaKey: true }), panel, true).action).toBe("forward");
  });
  it("uses Cmd+D only on mac and Ctrl+D elsewhere", () => {
    const d = (o: Partial<KeyInfo>) => key({ key: "d", ...o });
    expect(decide(d({ metaKey: true }), panel, true).action).toBe("drop");
    expect(decide(d({ ctrlKey: true }), panel, true).action).toBeNull();
    expect(decide(d({ ctrlKey: true }), panel, false).action).toBe("drop");
    expect(decide(d({ metaKey: true }), panel, false).action).toBeNull();
  });
  it("uses Cmd+R / Ctrl+R to send to Repeater outside popup", () => {
    const r = (o: Partial<KeyInfo>) => key({ key: "r", ...o });
    expect(decide(r({ metaKey: true }), panel, true)).toEqual({
      action: "sendToRepeater",
      swallow: true,
    });
    expect(decide(r({ ctrlKey: true }), panel, false)).toEqual({
      action: "sendToRepeater",
      swallow: true,
    });
    expect(decide(r({ ctrlKey: true }), { ...panel, noHelp: true }, false)).toEqual({
      action: null,
      swallow: false,
    });
  });
  it("swallows the bookmark shortcut but does not drop from a text field", () => {
    const field = { ...panel, isField: true };
    const r = decide(key({ key: "d", ctrlKey: true }), field, false);
    expect(r).toEqual({ action: null, swallow: true });
  });
  it("ignores fields except inside the raw editor", () => {
    const field = { ...panel, isField: true };
    expect(decide(key({ ctrlKey: true }), field, false).action).toBeNull();
    const editor = { ...field, inRawEditor: true };
    expect(decide(key({ ctrlKey: true }), editor, false).action).toBe("forward");
  });
  it("requires focus in the panel or on body", () => {
    const away = { ...panel, inPanel: false };
    expect(decide(key({ ctrlKey: true }), away, false)).toEqual({ action: null, swallow: false });
    expect(decide(key({ ctrlKey: true }), { ...away, isBody: true }, false).action).toBe("forward");
  });
  it("ignores auto-repeat, composition, alt and extra modifiers", () => {
    expect(decide(key({ ctrlKey: true, repeat: true }), panel, false).action).toBeNull();
    expect(decide(key({ ctrlKey: true, isComposing: true }), panel, false).action).toBeNull();
    expect(decide(key({ ctrlKey: true, altKey: true }), panel, false).action).toBeNull();
    expect(decide(key({ ctrlKey: true, metaKey: true }), panel, false).action).toBeNull();
    expect(decide(key({}), panel, false).action).toBeNull();
  });
});

describe("isQuiet", () => {
  it("is true only within the window after a selection change", () => {
    expect(isQuiet(1000 + QUIET_MS - 1, 1000)).toBe(true);
    expect(isQuiet(1000 + QUIET_MS, 1000)).toBe(false);
    expect(isQuiet(5000, 0)).toBe(false);
  });
});

describe("single keys", () => {
  const k = (key: string, over: Partial<KeyInfo> = {}) => key_(key, over);
  const key_ = (key: string, over: Partial<KeyInfo>) => ({
    key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    isComposing: false,
    ...over,
  });
  it("maps F, D and R only when the queue list has focus", () => {
    expect(decide(k("f"), list, true).action).toBe("forward");
    expect(decide(k("D"), list, true).action).toBe("drop");
    expect(decide(k("r"), list, false).action).toBe("forwardIntercept");
    expect(decide(k("f"), panel, true).action).toBeNull();
    expect(decide(k("f"), { ...list, isField: true }, true).action).toBeNull();
  });
  it("ignores modified, repeated and composed single keys", () => {
    expect(decide(k("f", { shiftKey: true }), list, true).action).toBeNull();
    expect(decide(k("f", { repeat: true }), list, true).action).toBeNull();
    expect(decide(k("f", { isComposing: true }), list, true).action).toBeNull();
    expect(decide(k("f", { altKey: true }), list, true).action).toBeNull();
  });
  it("opens the sheet with ? outside fields and editors", () => {
    expect(decide(k("?", { shiftKey: true }), panel, true).action).toBe("help");
    expect(decide(k("?", { shiftKey: true }), { ...panel, isField: true }, true).action).toBeNull();
    expect(
      decide(k("?", { shiftKey: true }), { ...panel, inRawEditor: true }, true).action,
    ).toBeNull();
  });
  it("suppresses actions while blocked but still allows the sheet toggle", () => {
    const blocked = { ...list, blocked: true };
    expect(decide(k("f"), blocked, true).action).toBeNull();
    expect(decide(key({ ctrlKey: true }), { ...panel, blocked: true }, false).action).toBeNull();
    expect(decide(k("?", { shiftKey: true }), blocked, true).action).toBe("help");
    expect(decide(k("?", { shiftKey: true }), { ...panel, noHelp: true }, true).action).toBeNull();
  });
  it("still swallows the bookmark shortcut while blocked", () => {
    const r = decide(key({ key: "d", ctrlKey: true }), { ...panel, blocked: true }, false);
    expect(r).toEqual({ action: null, swallow: true });
  });
});

describe("labels", () => {
  it("renders platform labels", () => {
    expect(shortcutLabel("forward", true)).toBe("⌘↵");
    expect(shortcutLabel("forwardIntercept", true)).toBe("⌘⇧↵");
    expect(shortcutLabel("drop", true)).toBe("⌘D");
    expect(shortcutLabel("forward", false)).toBe("Ctrl+Enter");
    expect(shortcutLabel("forwardIntercept", false)).toBe("Ctrl+Shift+Enter");
    expect(shortcutLabel("drop", false)).toBe("Ctrl+D");
  });
  it("gives aria-keyshortcuts values", () => {
    expect(ariaShortcut("drop", true)).toBe("Meta+D");
    expect(ariaShortcut("forwardIntercept", false)).toBe("Control+Shift+Enter");
  });
  it("lists every shortcut for the sheet", () => {
    const rows = shortcutRows(false).map((r) => r.keys);
    expect(rows).toEqual(
      expect.arrayContaining([
        "Ctrl+Enter",
        "Ctrl+Shift+Enter",
        "Ctrl+D",
        "Ctrl+R",
        "F",
        "D",
        "R",
        "?",
      ]),
    );
  });
});

describe("runWhenQuiet", () => {
  it("acts at once outside the quiet window", () => {
    const act = vi.fn();
    const schedule = vi.fn();
    runWhenQuiet(1_000, 1_000 - QUIET_MS, act, schedule);
    expect(act).toHaveBeenCalledOnce();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("defers inside the window for exactly the time left, and does not drop the key", () => {
    const act = vi.fn();
    const schedule = vi.fn();
    runWhenQuiet(1_100, 1_000, act, schedule);
    expect(act).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledWith(act, QUIET_MS - 100);
  });
});
