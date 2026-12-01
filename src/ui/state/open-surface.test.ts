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

  it("does not leak a rejected open as an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    stub(vi.fn(() => Promise.reject(new Error("no gesture"))));
    expect(() => openSurface("sidepanel")).not.toThrow();
    await new Promise((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
