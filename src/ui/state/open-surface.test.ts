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

  it("handles a rejected open instead of leaking it", async () => {
    const rejected = Promise.reject(new Error("no gesture"));
    const caught = vi.spyOn(rejected, "catch");
    stub(vi.fn(() => rejected));
    expect(() => openSurface("sidepanel")).not.toThrow();
    expect(caught).toHaveBeenCalledTimes(1);
    await expect(caught.mock.results[0]?.value).resolves.toBeUndefined();
  });
});
