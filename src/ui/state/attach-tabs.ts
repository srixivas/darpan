import { signal } from "@preact/signals";
import { isAttachableUrl } from "./layout";

export type TabOption = { id: number; label: string };

export const tabOptions = signal<TabOption[]>([]);
export const selectedTab = signal<number | null>(null);

export const TAB_REFRESH_DELAY_MS = 250;

export function sameOptions(a: readonly TabOption[], b: readonly TabOption[]): boolean {
  return a.length === b.length && a.every((o, i) => o.id === b[i]?.id && o.label === b[i]?.label);
}

export async function refreshTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({});
  const windowIds = [...new Set(tabs.map((t) => t.windowId))].sort((a, b) => a - b);
  // Name the window only when there is a choice, so the single-window list stays short.
  const where = (t: chrome.tabs.Tab): string =>
    (windowIds.length > 1 ? ` [window ${windowIds.indexOf(t.windowId) + 1}]` : "") +
    (t.incognito ? " [incognito]" : "");
  const next = tabs.flatMap((t) => {
    const url = t.url ?? "";
    if (t.id === undefined || !isAttachableUrl(url)) return [];
    return [{ id: t.id, label: `${t.title || url} — ${url}${where(t)}` }];
  });
  // Keep the old array when nothing changed, so an open <select> is not re-rendered.
  if (!sameOptions(tabOptions.peek(), next)) tabOptions.value = next;
  if (!tabOptions.peek().some((o) => o.id === selectedTab.peek()))
    selectedTab.value = tabOptions.peek()[0]?.id ?? null;
}

/** Keeps the list current as tabs change; bursts collapse into one trailing query. */
export function watchTabs(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void refreshTabs().catch(() => undefined), TAB_REFRESH_DELAY_MS);
  };
  const onUpdated = (_id: number, change: { url?: string; title?: string; status?: string }) => {
    if (change.url !== undefined || change.title !== undefined || change.status === "complete")
      schedule();
  };
  void refreshTabs().catch(() => undefined);
  window.addEventListener("focus", schedule);
  chrome.tabs.onCreated.addListener(schedule);
  chrome.tabs.onRemoved.addListener(schedule);
  chrome.tabs.onReplaced.addListener(schedule);
  chrome.tabs.onUpdated.addListener(onUpdated);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("focus", schedule);
    chrome.tabs.onCreated.removeListener(schedule);
    chrome.tabs.onRemoved.removeListener(schedule);
    chrome.tabs.onReplaced.removeListener(schedule);
    chrome.tabs.onUpdated.removeListener(onUpdated);
  };
}
