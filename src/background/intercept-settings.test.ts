import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SCOPE } from "../shared/filter/scope";
import { createWish, type InterceptSettings } from "./intercept-settings";

const SCOPE = { ...DEFAULT_SCOPE, methods: ["POST"] };

function settings(
  stored: { scope?: unknown; toggles?: unknown; resumeBanner?: boolean },
  fail = false,
) {
  const s = {
    load: vi.fn(() =>
      fail
        ? Promise.reject(new Error("no storage"))
        : Promise.resolve({ scope: stored.scope, toggles: stored.toggles }),
    ),
    saveScope: vi.fn(() => Promise.resolve()),
    saveToggles: vi.fn(() => Promise.resolve()),
    loadResumeBanner: vi.fn(() => Promise.resolve(stored.resumeBanner ?? false)),
    saveResumeBanner: vi.fn(() => Promise.resolve()),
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
    // Legacy `responses:false` meant "per-item only", which is now "marked", not "off".
    expect(wish.get()).toEqual({ requests: true, responses: false, responseMode: "marked" });
    expect(l).toHaveBeenCalledTimes(1);
  });

  it("loads stored responseMode including marked", async () => {
    const wish = createWish(
      settings({
        scope: SCOPE,
        toggles: { requests: false, responses: false, responseMode: "marked" },
      }),
      vi.fn(),
    );
    await wish.load(vi.fn(() => Promise.resolve()));
    expect(wish.get()).toEqual({ requests: false, responses: false, responseMode: "marked" });
  });

  it("ignores malformed values and a failed load", async () => {
    const applyScope = vi.fn(() => Promise.resolve());
    const bad = createWish(settings({ scope: { x: 1 }, toggles: { requests: 1 } }), vi.fn());
    await bad.load(applyScope);
    const badMode = createWish(
      settings({ toggles: { requests: false, responses: false, responseMode: "bogus" } }),
      vi.fn(),
    );
    await badMode.load(applyScope);
    const log = vi.fn();
    await createWish(settings({}, true), log).load(applyScope);
    expect(applyScope).not.toHaveBeenCalled();
    expect(bad.get()).toEqual({ requests: false, responses: false, responseMode: "marked" });
    expect(badMode.get()).toEqual({ requests: false, responses: false, responseMode: "marked" });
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
    expect(wish.get()).toEqual({ requests: false, responses: true, responseMode: "all" });
    expect(store.saveToggles).toHaveBeenCalledWith({
      requests: false,
      responses: true,
      responseMode: "all",
    });
    expect(store.saveScope).toHaveBeenCalledWith(DEFAULT_SCOPE);
  });

  it("resets requests:true on browser startup, preserves scope, and sets resumeBanner", async () => {
    const store = settings({ scope: SCOPE, toggles: { requests: true, responses: false } });
    const wish = createWish(store, vi.fn());
    const applyScope = vi.fn(() => Promise.resolve());
    wish.onBrowserStartup();
    await wish.load(applyScope);

    expect(applyScope).toHaveBeenCalledWith(SCOPE);
    expect(wish.get()).toEqual({ requests: false, responses: false, responseMode: "marked" });
    expect(wish.resumeBanner()).toBe(true);
    expect(store.saveToggles).toHaveBeenCalledWith({
      requests: false,
      responses: false,
      responseMode: "marked",
    });
    expect(store.saveResumeBanner).toHaveBeenCalledWith(true);
  });

  it("handles onBrowserStartup arriving after load already resolved", async () => {
    const store = settings({ scope: SCOPE, toggles: { requests: true, responses: false } });
    const wish = createWish(store, vi.fn());
    await wish.load(vi.fn(() => Promise.resolve()));
    expect(wish.get().requests).toBe(true);

    wish.onBrowserStartup();
    expect(wish.get()).toEqual({ requests: false, responses: false, responseMode: "marked" });
    expect(wish.resumeBanner()).toBe(true);
    expect(store.saveToggles).toHaveBeenCalledWith({
      requests: false,
      responses: false,
      responseMode: "marked",
    });
    expect(store.saveResumeBanner).toHaveBeenCalledWith(true);
  });

  it("does not show resumeBanner on browser startup when requests was false or malformed", async () => {
    const offStore = settings({ toggles: { requests: false, responses: true } });
    const offWish = createWish(offStore, vi.fn());
    offWish.onBrowserStartup();
    await offWish.load(vi.fn(() => Promise.resolve()));
    expect(offWish.get()).toEqual({ requests: false, responses: true, responseMode: "all" });
    expect(offWish.resumeBanner()).toBe(false);

    const badStore = settings({ toggles: { requests: "yes", responses: false } });
    const badWish = createWish(badStore, vi.fn());
    badWish.onBrowserStartup();
    await badWish.load(vi.fn(() => Promise.resolve()));
    expect(badWish.get()).toEqual({ requests: false, responses: false, responseMode: "marked" });
    expect(badWish.resumeBanner()).toBe(false);
  });

  it("preserves requests:true on service-worker restart and keeps session resumeBanner", async () => {
    const swStore = settings({ toggles: { requests: true, responses: false } });
    const swWish = createWish(swStore, vi.fn());
    await swWish.load(vi.fn(() => Promise.resolve()));
    expect(swWish.get()).toEqual({ requests: true, responses: false, responseMode: "marked" });
    expect(swWish.resumeBanner()).toBe(false);

    const postStartupStore = settings({
      toggles: { requests: false, responses: false },
      resumeBanner: true,
    });
    const postStartupWish = createWish(postStartupStore, vi.fn());
    await postStartupWish.load(vi.fn(() => Promise.resolve()));
    expect(postStartupWish.get().requests).toBe(false);
    expect(postStartupWish.resumeBanner()).toBe(true);
  });

  it("clears resumeBanner on dismiss or when requests are enabled", async () => {
    const store1 = settings({ toggles: { requests: true, responses: false } });
    const wish1 = createWish(store1, vi.fn());
    wish1.onBrowserStartup();
    await wish1.load(vi.fn(() => Promise.resolve()));
    expect(wish1.resumeBanner()).toBe(true);

    wish1.dismissResumeBanner();
    expect(wish1.resumeBanner()).toBe(false);
    expect(wish1.get().requests).toBe(false);
    expect(store1.saveResumeBanner).toHaveBeenLastCalledWith(false);

    const store2 = settings({ toggles: { requests: true, responses: false } });
    const wish2 = createWish(store2, vi.fn());
    wish2.onBrowserStartup();
    await wish2.load(vi.fn(() => Promise.resolve()));
    wish2.set({ requests: true, responses: false });
    expect(wish2.resumeBanner()).toBe(false);
    expect(wish2.get().requests).toBe(true);
    expect(store2.saveResumeBanner).toHaveBeenLastCalledWith(false);
  });

  it("tracks hasStoredScope across load, malformed values, and saveScope", async () => {
    const empty = createWish(settings({}), vi.fn());
    expect(empty.hasStoredScope()).toBe(false);
    await empty.load(vi.fn(() => Promise.resolve()));
    expect(empty.hasStoredScope()).toBe(false);
    empty.saveScope(DEFAULT_SCOPE);
    expect(empty.hasStoredScope()).toBe(true);

    const malformed = createWish(settings({ scope: { bad: 1 } }), vi.fn());
    await malformed.load(vi.fn(() => Promise.resolve()));
    expect(malformed.hasStoredScope()).toBe(false);

    const valid = createWish(settings({ scope: SCOPE }), vi.fn());
    await valid.load(vi.fn(() => Promise.resolve()));
    expect(valid.hasStoredScope()).toBe(true);
  });
});
