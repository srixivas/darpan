/**
 * Call as the first statement of a click handler: `sidePanel.open` needs the user gesture, which
 * the service worker never has and which expires within seconds. WINDOW_ID_CURRENT keeps it
 * synchronous (no window lookup first).
 */
export function openSurface(target: "sidepanel" | "dashboard"): void {
  if (target === "dashboard") {
    void chrome.tabs.create({ url: chrome.runtime.getURL("src/ui/index.html") });
    return;
  }
  chrome.sidePanel
    .open({ windowId: chrome.windows.WINDOW_ID_CURRENT })
    // A missing gesture or a closed window must not surface as an unhandled rejection.
    .catch(() => undefined);
}

/** No longer needed (the window id is not cached); remove with its call in main.tsx. */
export function primeWindowId(): Promise<void> {
  return Promise.resolve();
}
