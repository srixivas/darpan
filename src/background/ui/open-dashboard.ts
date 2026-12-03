import { openDashboardWith, type DashboardRoute } from "../../shared/dashboard-route";

/** Chrome-backed opener for the service worker (icon click); the UI pages bind the same helper. */
export function openDashboard(route: DashboardRoute = {}): Promise<boolean> {
  return openDashboardWith(
    {
      baseUrl: chrome.runtime.getURL(""),
      query: (pattern) => chrome.tabs.query({ url: pattern }),
      currentWindowId: async () => (await chrome.windows.getLastFocused()).id,
      activate: (id, url) => chrome.tabs.update(id, url ? { active: true, url } : { active: true }),
      focusWindow: (id) => chrome.windows.update(id, { focused: true }),
      create: (url) => chrome.tabs.create({ url }),
    },
    route,
  );
}
