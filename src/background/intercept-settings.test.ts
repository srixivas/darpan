import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SCOPE } from "../shared/filter/scope";
import { createWish, type InterceptSettings } from "./intercept-settings";

const SCOPE = { ...DEFAULT_SCOPE, methods: ["POST"] };

function settings(stored: { scope?: unknown; toggles?: unknown }, fail = false) {
  const s = {
    load: vi.fn(() =>
      fail
        ? Promise.reject(new Error("no storage"))
        : Promise.resolve({ scope: stored.scope, toggles: stored.toggles }),
    ),
    saveScope: vi.fn(() => Promise.resolve()),
    saveToggles: vi.fn(() => Promise.resolve()),
  };
  return s satisfies InterceptSettings;
}

describe("createWish", () => {
  it("loads valid stored toggles and scope", async () => {
    const wish = createWish(
      settings({ scope: SCOPE, toggles: { requests: true, responses: false } }),
      vi.fn(),
    );
    const applyScope = vi.fn(() => Promise.resolve());
    const l = vi.fn();
    wish.onChange(l);
    await wish.load(applyScope);
    expect(applyScope).toHaveBeenCalledWith(SCOPE);
    expect(wish.get()).toEqual({ requests: true, responses: false });
    expect(l).toHaveBeenCalledTimes(1);
  });

  it("ignores malformed values and a failed load", async () => {
    const applyScope = vi.fn(() => Promise.resolve());
    const bad = createWish(settings({ scope: { x: 1 }, toggles: { requests: 1 } }), vi.fn());
    await bad.load(applyScope);
    const log = vi.fn();
    await createWish(settings({}, true), log).load(applyScope);
    expect(applyScope).not.toHaveBeenCalled();
    expect(bad.get()).toEqual({ requests: false, responses: false });
    expect(log).toHaveBeenCalledWith("loading settings failed", expect.any(Error));
  });

  it("values set before the load win and are persisted", async () => {
    const store = settings({ scope: SCOPE, toggles: { requests: true, responses: true } });
    const wish = createWish(store, vi.fn());
    wish.set({ requests: false, responses: true });
    wish.saveScope(DEFAULT_SCOPE);
    const applyScope = vi.fn(() => Promise.resolve());
    await wish.load(applyScope);
    expect(applyScope).not.toHaveBeenCalled();
    expect(wish.get()).toEqual({ requests: false, responses: true });
    expect(store.saveToggles).toHaveBeenCalledWith({ requests: false, responses: true });
    expect(store.saveScope).toHaveBeenCalledWith(DEFAULT_SCOPE);
  });
});
