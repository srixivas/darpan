import { afterEach, describe, expect, it, vi } from "vitest";
import { dashboardOpen, openDashboard } from "./open-dashboard";

const BASE = "chrome-extension://abc/";

function stub(tabs: { id: number; windowId: number; url: string }[], state = "normal") {
  const c = {
    runtime: { getURL: (p: string) => `${BASE}${p}` },
    tabs: {
      query: vi.fn(() => Promise.resolve(tabs)),
      update: vi.fn(() => Promise.resolve()),
      create: vi.fn(() => Promise.resolve()),
    },
    windows: {
      getLastFocused: vi.fn(() => Promise.resolve({ id: 1 })),
      get: vi.fn((id: number) => Promise.resolve({ id, state })),
      update: vi.fn(() => Promise.resolve()),
    },
  };
  vi.stubGlobal("chrome", c);
  return c;
}

afterEach(() => vi.unstubAllGlobals());

describe("background openDashboard", () => {
  it("focuses the existing dashboard tab and window instead of creating one", async () => {
    const c = stub([{ id: 9, windowId: 3, url: `${BASE}src/ui/index.html` }]);
    await openDashboard();
    expect(c.tabs.query).toHaveBeenCalledWith({ url: `${BASE}src/ui/index.html*` });
    expect(c.tabs.update).toHaveBeenCalledWith(9, { active: true });
    expect(c.windows.update).toHaveBeenCalledWith(3, { focused: true });
    expect(c.tabs.create).not.toHaveBeenCalled();
  });
  it("restores a minimized window while focusing it", async () => {
    const c = stub([{ id: 9, windowId: 3, url: `${BASE}src/ui/index.html` }], "minimized");
    await openDashboard();
    expect(c.windows.update).toHaveBeenCalledWith(3, { focused: true, state: "normal" });
  });
  it("creates the dashboard when none is open", async () => {
    const c = stub([]);
    await openDashboard();
    expect(c.tabs.create).toHaveBeenCalledWith({ url: `${BASE}src/ui/index.html`, windowId: 1 });
  });
});

describe("dashboardOpen", () => {
  it("is true for the dashboard tab, with or without a route", async () => {
    stub([{ id: 1, windowId: 1, url: `${BASE}src/ui/index.html#section=repeater` }]);
    expect(await dashboardOpen()).toBe(true);
  });

  it("ignores surface test pages and other extension pages", async () => {
    stub([
      { id: 1, windowId: 1, url: `${BASE}src/ui/index.html?surface=popup` },
      { id: 2, windowId: 1, url: `${BASE}src/ui/sidepanel.html` },
    ]);
    expect(await dashboardOpen()).toBe(false);
  });
});
