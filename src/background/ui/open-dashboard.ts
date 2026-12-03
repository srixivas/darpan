import {
  isDashboardUrl,
  openDashboardWith,
  type DashboardRoute,
} from "../../shared/dashboard-route";

/** Chrome-backed opener for the service worker (icon click); the UI pages bind the same helper. */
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

/** Whether a dashboard tab exists in any window; says nothing about its page being responsive. */
export async function dashboardOpen(): Promise<boolean> {
  const base = chrome.runtime.getURL("");
  const tabs = await chrome.tabs.query({ url: `${base}*` });
  return tabs.some((t) => t.url !== undefined && isDashboardUrl(t.url, base));
}
