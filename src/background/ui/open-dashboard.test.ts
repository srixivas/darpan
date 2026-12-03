import { afterEach, describe, expect, it, vi } from "vitest";
import { openDashboard } from "./open-dashboard";

const BASE = "chrome-extension://abc/";

function stub(tabs: { id: number; windowId: number; url: string }[]) {
  const c = {
    runtime: { getURL: (p: string) => `${BASE}${p}` },
    tabs: {
      query: vi.fn(() => Promise.resolve(tabs)),
      update: vi.fn(() => Promise.resolve()),
      create: vi.fn(() => Promise.resolve()),
    },
    windows: {
      getLastFocused: vi.fn(() => Promise.resolve({ id: 1 })),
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
  it("creates the dashboard when none is open", async () => {
    const c = stub([]);
    await openDashboard();
    expect(c.tabs.create).toHaveBeenCalledWith({ url: `${BASE}src/ui/index.html` });
  });
});
