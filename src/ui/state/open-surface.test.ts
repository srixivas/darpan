import { afterEach, describe, expect, it, vi } from "vitest";
import { openSurface } from "./open-surface";

const stub = (open = vi.fn(() => Promise.resolve())) => {
  const c = {
    runtime: { getURL: (p: string) => `chrome-extension://x/${p}` },
    tabs: { create: vi.fn(() => Promise.resolve()) },
    windows: { WINDOW_ID_CURRENT: -2 },
    sidePanel: { open },
  };
  vi.stubGlobal("chrome", c);
  return c;
};

afterEach(() => vi.unstubAllGlobals());

describe("openSurface", () => {
  it("opens the side panel synchronously for the current window", () => {
    const c = stub();
    openSurface("sidepanel");
    expect(c.sidePanel.open).toHaveBeenCalledTimes(1);
    expect(c.sidePanel.open).toHaveBeenCalledWith({ windowId: -2 });
    expect(c.tabs.create).not.toHaveBeenCalled();
  });

  it("opens the dashboard in a new tab", () => {
    const c = stub();
    openSurface("dashboard");
    expect(c.tabs.create).toHaveBeenCalledWith({ url: "chrome-extension://x/src/ui/index.html" });
    expect(c.sidePanel.open).not.toHaveBeenCalled();
  });

  it("resolves false, without throwing, when the side panel API is missing", async () => {
    const c = stub();
    delete (c as { sidePanel?: unknown }).sidePanel;
    await expect(openSurface("sidepanel")).resolves.toBe(false);
  });

  it("resolves true when the panel opens", async () => {
    stub();
    await expect(openSurface("sidepanel")).resolves.toBe(true);
  });

  it("resolves false, without throwing, when the open is refused", async () => {
    stub(vi.fn(() => Promise.reject(new Error("no gesture"))));
    await expect(openSurface("sidepanel")).resolves.toBe(false);
  });

  it("resolves false when the dashboard tab cannot be created", async () => {
    const c = stub();
    c.tabs.create = vi.fn(() => Promise.reject(new Error("closed")));
    await expect(openSurface("dashboard")).resolves.toBe(false);
  });
});
