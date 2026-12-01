import { signal } from "@preact/signals";
import { isAttachableUrl, type ActiveTab } from "./layout";

/** The active tab of this window, or null when it cannot be debugged (chrome://, new tab, …). */
export const activeTab = signal<ActiveTab | null>(null);

let seq = 0;

async function refresh(): Promise<void> {
  const mine = ++seq;
  try {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (mine !== seq) return;
    const url = t?.url ?? "";
    activeTab.value =
      t?.id !== undefined && isAttachableUrl(url) ? { id: t.id, title: t.title ?? "", url } : null;
  } catch {
    if (mine === seq) activeTab.value = null;
  }
}

/** Follows tab switches and navigations; returns the cleanup. */
export function trackActiveTab(): () => void {
  const onUpdated = (id: number, change: { url?: string; title?: string }) => {
    if (id !== activeTab.value?.id && activeTab.value !== null) return;
    if (change.url !== undefined || change.title !== undefined) void refresh();
  };
  void refresh();
  chrome.tabs.onActivated.addListener(refresh);
  chrome.tabs.onUpdated.addListener(onUpdated);
  window.addEventListener("focus", refresh);
  return () => {
    chrome.tabs.onActivated.removeListener(refresh);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    window.removeEventListener("focus", refresh);
  };
}
