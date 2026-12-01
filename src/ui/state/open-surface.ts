let cachedWindowId: number | undefined;

/** Caches the window id so `sidePanel.open` can be the first call of a click handler. */
export async function primeWindowId(): Promise<void> {
  try {
    cachedWindowId = (await chrome.windows.getCurrent()).id;
  } catch {
    cachedWindowId = undefined;
  }
}

/**
 * Call as the first statement of a click handler: `sidePanel.open` needs the user gesture, which
 * the service worker never has and which expires within seconds.
 */
export function openSurface(target: "sidepanel" | "dashboard"): void {
  if (target === "dashboard") {
    void chrome.tabs.create({ url: chrome.runtime.getURL("src/ui/index.html") });
    return;
  }
  if (cachedWindowId !== undefined) {
    void chrome.sidePanel.open({ windowId: cachedWindowId }).catch(() => undefined);
    return;
  }
  // Slow path: still inside the gesture window for a few seconds.
  void chrome.windows
    .getCurrent()
    .then((w) => (w.id === undefined ? undefined : chrome.sidePanel.open({ windowId: w.id })))
    .catch(() => undefined);
}
