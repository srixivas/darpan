import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import {
  chromeAttachApi,
  chromeInterceptSettings,
  chromeSessionStore,
  chromeTabEvents,
  chromeTabInfo,
} from "./adapters";

afterEach(() => vi.unstubAllGlobals());

describe("chrome adapters", () => {
  it("attaches and detaches with protocol 1.3", async () => {
    const dbg = { attach: vi.fn().mockResolvedValue(undefined), detach: vi.fn() };
    dbg.detach.mockResolvedValue(undefined);
    vi.stubGlobal("chrome", { debugger: dbg });
    await chromeAttachApi().attach(7);
    await chromeAttachApi().detach(7);
    expect(dbg.attach).toHaveBeenCalledWith({ tabId: 7 }, "1.3");
    expect(dbg.detach).toHaveBeenCalledWith({ tabId: 7 });
  });

  it("reports only a discard from tabs.onUpdated, and a replace as added then removed", () => {
    const updated: Array<(id: number, c: { discarded?: boolean; url?: string }) => void> = [];
    const replaced: Array<(a: number, r: number) => void> = [];
    vi.stubGlobal("chrome", {
      tabs: {
        onUpdated: { addListener: (l: never) => updated.push(l), removeListener: vi.fn() },
        onReplaced: { addListener: (l: never) => replaced.push(l), removeListener: vi.fn() },
      },
    });
    const events = chromeTabEvents();
    const discards = vi.fn();
    const swaps = vi.fn();
    events.onDiscarded(discards);
    events.onReplaced(swaps);
    updated[0]?.(3, { url: "https://example.com/" });
    updated[0]?.(3, { discarded: false });
    updated[0]?.(4, { discarded: true });
    replaced[0]?.(9, 3);
    expect(discards.mock.calls).toEqual([[4]]);
    expect(swaps.mock.calls).toEqual([[9, 3]]);
  });

  it("stores the record under darpan.session and removes it on null", async () => {
    const session = {
      get: vi.fn().mockResolvedValue({ "darpan.session": { tabId: 2 } }),
      set: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    vi.stubGlobal("chrome", { storage: { session } });
    const store = chromeSessionStore();
    expect(await store.load()).toEqual({ tabId: 2 });
    await store.save({ tabId: 3 });
    expect(session.set).toHaveBeenCalledWith({ "darpan.session": { tabId: 3 } });
    await store.save(null);
    expect(session.remove).toHaveBeenCalledWith("darpan.session");
  });

  it("rejects a malformed stored record as null", async () => {
    const session = { get: vi.fn().mockResolvedValue({ "darpan.session": { tabId: "x" } }) };
    vi.stubGlobal("chrome", { storage: { session } });
    expect(await chromeSessionStore().load()).toBeNull();
  });

  it("returns tab title/url, or null when the tab is gone", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ title: "T", url: "https://example.com/" })
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("No tab with id"));
    vi.stubGlobal("chrome", { tabs: { get } });
    const tabs = chromeTabInfo();
    expect(await tabs.get(1)).toEqual({ title: "T", url: "https://example.com/" });
    expect(await tabs.get(1)).toEqual({ title: "", url: "" });
    expect(await tabs.get(2)).toBeNull();
  });

  it("keeps intercept settings in local storage under darpan.scope and darpan.intercept", async () => {
    const local = {
      get: vi.fn().mockResolvedValue({ "darpan.scope": { x: 1 }, "darpan.intercept": "junk" }),
      set: vi.fn().mockResolvedValue(undefined),
    };
    vi.stubGlobal("chrome", { storage: { local } });
    const settings = chromeInterceptSettings();
    expect(await settings.load()).toEqual({ scope: { x: 1 }, toggles: "junk" });
    expect(local.get).toHaveBeenCalledWith(["darpan.scope", "darpan.intercept"]);
    await settings.saveScope(DEFAULT_SCOPE);
    await settings.saveToggles({ requests: true, responses: false });
    expect(local.set).toHaveBeenCalledWith({ "darpan.scope": DEFAULT_SCOPE });
    expect(local.set).toHaveBeenCalledWith({
      "darpan.intercept": { requests: true, responses: false },
    });
  });
});
