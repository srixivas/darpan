import { afterEach, describe, expect, it, vi } from "vitest";
import { openPanelForIntercept, panelFailed } from "./panel-guard";

const stub = (open: () => Promise<void>) =>
  vi.stubGlobal("chrome", { windows: { WINDOW_ID_CURRENT: -2 }, sidePanel: { open } });

afterEach(() => vi.unstubAllGlobals());

describe("openPanelForIntercept", () => {
  it("flags a refused open and clears it on the next success", async () => {
    stub(() => Promise.reject(new Error("no gesture")));
    openPanelForIntercept();
    await vi.waitFor(() => expect(panelFailed.value).toBe(true));
    stub(() => Promise.resolve());
    openPanelForIntercept();
    await vi.waitFor(() => expect(panelFailed.value).toBe(false));
  });

  it("flags an unsupported side panel API without throwing", async () => {
    vi.stubGlobal("chrome", { windows: { WINDOW_ID_CURRENT: -2 } });
    expect(() => openPanelForIntercept()).not.toThrow();
    await vi.waitFor(() => expect(panelFailed.value).toBe(true));
  });
});
