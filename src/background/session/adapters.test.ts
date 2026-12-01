import { afterEach, describe, expect, it, vi } from "vitest";
import { chromeAttachApi, chromeSessionStore, chromeTabInfo } from "./adapters";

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
});
