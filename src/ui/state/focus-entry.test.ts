import { afterEach, describe, expect, it, vi } from "vitest";
import { FOCUS_KEY, FOCUS_MAX_AGE_MS, parseFocusRequest, watchEntryFocus } from "./focus-entry";

describe("parseFocusRequest", () => {
  it("accepts a fresh request", () => expect(parseFocusRequest({ id: 7, at: 1000 }, 1500)).toBe(7));
  it("ignores a stale request", () =>
    expect(parseFocusRequest({ id: 7, at: 1000 }, 1000 + FOCUS_MAX_AGE_MS + 1)).toBeNull());
  it("ignores a request from the future", () =>
    expect(parseFocusRequest({ id: 7, at: 5000 }, 1000)).toBeNull());
  it("rejects malformed values", () => {
    for (const v of [
      undefined,
      null,
      3,
      "x",
      {},
      { id: "1", at: 1 },
      { id: 1.5, at: 1 },
      { id: 1 },
    ])
      expect(parseFocusRequest(v, 1)).toBeNull();
  });
});

describe("watchEntryFocus", () => {
  type Change = (c: Record<string, { newValue?: unknown }>, area: string) => void;
  function stub(initial: unknown) {
    let onChanged: Change | undefined;
    const remove = vi.fn(() => Promise.resolve());
    vi.stubGlobal("chrome", {
      storage: {
        session: { get: vi.fn(() => Promise.resolve({ [FOCUS_KEY]: initial })), remove },
        onChanged: {
          addListener: (l: Change) => (onChanged = l),
          removeListener: vi.fn(),
        },
      },
    });
    return { remove, change: (c: Parameters<Change>[0], a = "session") => onChanged?.(c, a) };
  }
  afterEach(() => vi.unstubAllGlobals());

  it("takes a request stored before the page loaded, and removes the key", async () => {
    const s = stub({ id: 4, at: Date.now() });
    const got = vi.fn();
    watchEntryFocus(got);
    await vi.waitFor(() => expect(got).toHaveBeenCalledWith(4));
    expect(s.remove).toHaveBeenCalledWith(FOCUS_KEY);
  });

  it("ignores a stale stored request", async () => {
    const s = stub({ id: 4, at: Date.now() - FOCUS_MAX_AGE_MS - 1000 });
    const got = vi.fn();
    watchEntryFocus(got);
    await Promise.resolve();
    await Promise.resolve();
    expect(got).not.toHaveBeenCalled();
    expect(s.remove).not.toHaveBeenCalled();
  });

  it("takes a later change in the session area only", () => {
    const s = stub(undefined);
    const got = vi.fn();
    watchEntryFocus(got);
    s.change({ [FOCUS_KEY]: { newValue: { id: 8, at: Date.now() } } }, "local");
    expect(got).not.toHaveBeenCalled();
    s.change({ other: { newValue: 1 } });
    expect(got).not.toHaveBeenCalled();
    s.change({ [FOCUS_KEY]: { newValue: { id: 8, at: Date.now() } } });
    expect(got).toHaveBeenCalledWith(8);
    expect(s.remove).toHaveBeenCalledWith(FOCUS_KEY);
  });

  it("returns a cleanup that removes the listener", () => {
    stub(undefined);
    const stop = watchEntryFocus(() => undefined);
    stop();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
  });
});
