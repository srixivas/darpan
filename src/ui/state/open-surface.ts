import { openDashboardWith, type DashboardRoute } from "../../shared/dashboard-route";

/**
 * Focuses the one dashboard tab (any window) and routes it in place, or creates it when none is
 * open. Start it straight from the click handler: the popup closes once focus moves.
 */
export function openDashboard(route: DashboardRoute = {}): Promise<boolean> {
  return openDashboardWith(
    {
      baseUrl: chrome.runtime.getURL(""),
      query: (pattern) => chrome.tabs.query({ url: pattern }),
      currentWindow: () => chrome.windows.getLastFocused(),
      activate: (id, url) => chrome.tabs.update(id, url ? { active: true, url } : { active: true }),
      focusWindow: async (id) => {
        // A minimized window stays hidden under a plain focus.
        const w = await chrome.windows.get(id);
        await chrome.windows.update(
          id,
          w.state === "minimized" ? { focused: true, state: "normal" } : { focused: true },
        );
      },
      create: (url, windowId) =>
        chrome.tabs.create(windowId !== undefined ? { url, windowId } : { url }),
    },
    route,
  );
}

/**
 * Call as the first statement of a click handler: `sidePanel.open` needs the user gesture, which
 * the service worker never has and which expires within seconds. WINDOW_ID_CURRENT keeps it
 * synchronous (no window lookup first). Resolves to whether the surface could be opened.
 */
export function openSurface(target: "sidepanel" | "dashboard"): Promise<boolean> {
  if (target === "dashboard") return openDashboard();
  // Absent in some Chromium-based browsers; report it like any other refusal.
  if (typeof chrome.sidePanel?.open !== "function") return Promise.resolve(false);
  return chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT }).then(
    () => true,
    // A missing gesture or a closed window must not surface as an unhandled rejection.
    () => false,
  );
}

export const sidePanelSupported = (): boolean => typeof chrome.sidePanel?.open === "function";
