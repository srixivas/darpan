import { describe, expect, it } from "vitest";
import {
  QUIET_MS,
  decide,
  isMacPlatform,
  isQuiet,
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
const panel: KeyContext = { isField: false, inRawEditor: false, inPanel: true, isBody: false };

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
    const away = { isField: false, inRawEditor: false, inPanel: false, isBody: false };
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
