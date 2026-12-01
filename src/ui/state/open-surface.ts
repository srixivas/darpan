/**
 * Call as the first statement of a click handler: `sidePanel.open` needs the user gesture, which
 * the service worker never has and which expires within seconds. WINDOW_ID_CURRENT keeps it
 * synchronous (no window lookup first). Resolves to whether the surface could be opened.
 */
export function openSurface(target: "sidepanel" | "dashboard"): Promise<boolean> {
  if (target === "dashboard") {
    return chrome.tabs.create({ url: chrome.runtime.getURL("src/ui/index.html") }).then(
      () => true,
      () => false,
    );
  }
  // Absent in some Chromium-based browsers; report it like any other refusal.
  if (typeof chrome.sidePanel?.open !== "function") return Promise.resolve(false);
  return chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT }).then(
    () => true,
    // A missing gesture or a closed window must not surface as an unhandled rejection.
    () => false,
  );
}

export const sidePanelSupported = (): boolean => typeof chrome.sidePanel?.open === "function";
