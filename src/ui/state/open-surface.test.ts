import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const chromeStub = (windowId?: number) => ({
  runtime: { getURL: (p: string) => `chrome-extension://x/${p}` },
  tabs: { create: vi.fn((o: unknown) => (order.push("tabs.create"), Promise.resolve(o))) },
  windows: { getCurrent: vi.fn(() => Promise.resolve({ id: windowId })) },
  sidePanel: { open: vi.fn((o: unknown) => (order.push("sidePanel.open"), Promise.resolve(o))) },
});

async function load() {
  vi.resetModules();
  return import("./open-surface");
}

beforeEach(() => (order.length = 0));
afterEach(() => vi.unstubAllGlobals());

describe("openSurface", () => {
  it("opens the side panel synchronously with the cached window id", async () => {
    const c = chromeStub(7);
    vi.stubGlobal("chrome", c);
    const m = await load();
    await m.primeWindowId();
    m.openSurface("sidepanel");
    expect(c.sidePanel.open).toHaveBeenCalledTimes(1);
    expect(c.sidePanel.open).toHaveBeenCalledWith({ windowId: 7 });
    expect(c.windows.getCurrent).toHaveBeenCalledTimes(1);
  });

  it("falls back to asking for the window when nothing is cached", async () => {
    const c = chromeStub(9);
    vi.stubGlobal("chrome", c);
    const m = await load();
    m.openSurface("sidepanel");
    await vi.waitFor(() => expect(c.sidePanel.open).toHaveBeenCalledWith({ windowId: 9 }));
  });

  it("opens the dashboard in a new tab", async () => {
    const c = chromeStub();
    vi.stubGlobal("chrome", c);
    const m = await load();
    m.openSurface("dashboard");
    expect(c.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://x/src/ui/index.html",
    });
    expect(c.sidePanel.open).not.toHaveBeenCalled();
  });

  it("swallows a rejected open", async () => {
    const c = chromeStub(1);
    c.sidePanel.open.mockRejectedValueOnce(new Error("no gesture"));
    vi.stubGlobal("chrome", c);
    const m = await load();
    await m.primeWindowId();
    expect(() => m.openSurface("sidepanel")).not.toThrow();
    await Promise.resolve();
  });
});
