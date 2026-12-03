import { describe, expect, it, vi } from "vitest";
import {
  buildDashboardHash,
  isDashboardUrl,
  openDashboardWith,
  parseDashboardHash,
  type DashboardOpenerApi,
  type DashboardTabInfo,
} from "./dashboard-route";

const BASE = "chrome-extension://abc/";
const DASH = `${BASE}src/ui/index.html`;

describe("dashboard hash route", () => {
  it("round-trips section and entry", () => {
    const route = { section: "Repeater", entryId: 12, nonce: "n-1" };
    expect(parseDashboardHash(buildDashboardHash(route))).toEqual(route);
  });
  it("is empty for an empty route", () => {
    expect(buildDashboardHash({})).toBe("");
    expect(parseDashboardHash("")).toEqual({});
  });
  it("ignores an entry without a nonce and malformed entries", () => {
    expect(buildDashboardHash({ entryId: 3 })).toBe("");
    expect(parseDashboardHash("#entry=3")).toEqual({});
    expect(parseDashboardHash("#entry=abc&n=x")).toEqual({});
    expect(parseDashboardHash(`#entry=1&n=${"x".repeat(101)}`)).toEqual({});
  });
});

describe("isDashboardUrl", () => {
  it("matches the dashboard with or without a hash or unrelated query", () => {
    expect(isDashboardUrl(DASH, BASE)).toBe(true);
    expect(isDashboardUrl(`${DASH}#section=Repeater`, BASE)).toBe(true);
    expect(isDashboardUrl(`${DASH}?x=1`, BASE)).toBe(true);
  });
  it("rejects ?surface= URLs, other pages and other extensions", () => {
    expect(isDashboardUrl(`${DASH}?surface=popup`, BASE)).toBe(false);
    expect(isDashboardUrl(`${BASE}src/ui/popup.html`, BASE)).toBe(false);
    expect(isDashboardUrl(`${DASH}x`, BASE)).toBe(false);
    expect(isDashboardUrl(`chrome-extension://other/src/ui/index.html`, BASE)).toBe(false);
  });
});

function fake(tabs: DashboardTabInfo[], current: number | undefined = 1, incognito = false) {
  const api = {
    baseUrl: BASE,
    query: vi.fn(() => Promise.resolve(tabs)),
    currentWindow: vi.fn(() => Promise.resolve({ id: current, incognito })),
    activate: vi.fn<DashboardOpenerApi["activate"]>(() => Promise.resolve()),
    focusWindow: vi.fn<DashboardOpenerApi["focusWindow"]>(() => Promise.resolve()),
    create: vi.fn<DashboardOpenerApi["create"]>(() => Promise.resolve()),
  } satisfies DashboardOpenerApi;
  return api;
}

describe("openDashboardWith", () => {
  it("focuses an existing tab and window without creating", async () => {
    const api = fake([{ id: 5, windowId: 1, url: DASH }]);
    await expect(openDashboardWith(api)).resolves.toBe(true);
    expect(api.activate).toHaveBeenCalledWith(5, undefined);
    expect(api.focusWindow).toHaveBeenCalledWith(1);
    expect(api.create).not.toHaveBeenCalled();
  });
  it("routes the existing tab through its hash", async () => {
    const api = fake([{ id: 5, windowId: 1, url: DASH }]);
    await openDashboardWith(api, { section: "History" });
    expect(api.activate).toHaveBeenCalledWith(5, `${DASH}#section=History`);
  });
  it("prefers the current window", async () => {
    const api = fake(
      [
        { id: 5, windowId: 2, url: DASH },
        { id: 6, windowId: 1, url: DASH },
      ],
      1,
    );
    await openDashboardWith(api);
    expect(api.activate).toHaveBeenCalledWith(6, undefined);
    expect(api.focusWindow).toHaveBeenCalledWith(1);
  });
  it("ignores ?surface= tabs and creates when none is left", async () => {
    const api = fake([{ id: 5, windowId: 1, url: `${DASH}?surface=sidepanel` }]);
    await openDashboardWith(api, { section: "Repeater", entryId: 2, nonce: "n" });
    expect(api.activate).not.toHaveBeenCalled();
    expect(api.create).toHaveBeenCalledWith(`${DASH}#section=Repeater&entry=2&n=n`, 1);
  });
  it("keeps an existing tab's own query when routing, so only the hash changes", async () => {
    const api = fake([{ id: 5, windowId: 1, url: `${DASH}?x=1` }]);
    await openDashboardWith(api, { section: "History" });
    expect(api.activate).toHaveBeenCalledWith(5, `${DASH}?x=1#section=History`);
  });
  it("an incognito click ignores normal dashboards and creates in its window", async () => {
    const api = fake([{ id: 5, windowId: 2, url: DASH }], 7, true);
    await openDashboardWith(api);
    expect(api.activate).not.toHaveBeenCalled();
    expect(api.create).toHaveBeenCalledWith(DASH, 7);
  });
  it("an incognito click reuses an incognito dashboard", async () => {
    const api = fake(
      [
        { id: 5, windowId: 2, url: DASH },
        { id: 6, windowId: 8, url: DASH, incognito: true },
      ],
      7,
      true,
    );
    await openDashboardWith(api);
    expect(api.activate).toHaveBeenCalledWith(6, undefined);
  });
  it("a normal click ignores incognito dashboards", async () => {
    const api = fake([{ id: 6, windowId: 8, url: DASH, incognito: true }], 1, false);
    await openDashboardWith(api);
    expect(api.activate).not.toHaveBeenCalled();
    expect(api.create).toHaveBeenCalledWith(DASH, 1);
  });
  it("creates when the update rejects", async () => {
    const api = fake([{ id: 5, windowId: 1, url: DASH }]);
    api.activate.mockRejectedValueOnce(new Error("No tab"));
    await expect(openDashboardWith(api)).resolves.toBe(true);
    expect(api.create).toHaveBeenCalledWith(DASH, 1);
  });
  it("still succeeds when focusing the window fails", async () => {
    const api = fake([{ id: 5, windowId: 1, url: DASH }]);
    api.focusWindow.mockRejectedValueOnce(new Error("gone"));
    await expect(openDashboardWith(api)).resolves.toBe(true);
    expect(api.create).not.toHaveBeenCalled();
  });
  it("resolves false when nothing can be opened", async () => {
    const api = fake([]);
    api.create.mockRejectedValueOnce(new Error("closed"));
    await expect(openDashboardWith(api)).resolves.toBe(false);
  });
});
