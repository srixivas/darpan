import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { online, send, session } from "../state/bg-client";
import { isAttachableUrl } from "../state/layout";
import { describeSession } from "./attach-state";
import { BgError } from "./BgError";

type TabOption = { id: number; label: string };

const options = signal<TabOption[]>([]);
const selected = signal<number | null>(null);

async function refreshTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({});
  const windowIds = [...new Set(tabs.map((t) => t.windowId))].sort((a, b) => a - b);
  // Name the window only when there is a choice, so the single-window list stays short.
  const where = (t: chrome.tabs.Tab): string =>
    (windowIds.length > 1 ? ` [window ${windowIds.indexOf(t.windowId) + 1}]` : "") +
    (t.incognito ? " [incognito]" : "");
  options.value = tabs.flatMap((t) => {
    const url = t.url ?? "";
    if (t.id === undefined || !isAttachableUrl(url)) return [];
    return [{ id: t.id, label: `${t.title || url} — ${url}${where(t)}` }];
  });
  if (!options.value.some((o) => o.id === selected.value))
    selected.value = options.value[0]?.id ?? null;
}

export function AttachBar() {
  useEffect(() => {
    // Tabs open, close and navigate while the bar stays mounted, so follow them instead of
    // waiting for a focus event. Bursts (a page load fires several) collapse into one query.
    let queued = false;
    const onFocus = () => {
      if (queued) return;
      queued = true;
      void Promise.resolve().then(() => {
        queued = false;
        return refreshTabs().catch(() => undefined);
      });
    };
    onFocus();
    window.addEventListener("focus", onFocus);
    chrome.tabs.onCreated.addListener(onFocus);
    chrome.tabs.onRemoved.addListener(onFocus);
    chrome.tabs.onUpdated.addListener(onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      chrome.tabs.onCreated.removeListener(onFocus);
      chrome.tabs.onRemoved.removeListener(onFocus);
      chrome.tabs.onUpdated.removeListener(onFocus);
    };
  }, []);

  const s = session.value;
  const busy = s.kind === "attached" || s.kind === "attaching";
  return (
    <div class="attach-bar">
      <select
        data-testid="attach-select"
        value={selected.value ?? ""}
        disabled={busy || !online.value}
        onFocus={() => void refreshTabs()}
        onChange={(e) => (selected.value = Number(e.currentTarget.value))}
      >
        {options.value.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      {busy ? (
        <button
          type="button"
          data-testid="detach-button"
          disabled={!online.value}
          onClick={() => send({ type: "detach" })}
        >
          Detach
        </button>
      ) : (
        <button
          type="button"
          data-testid="attach-button"
          disabled={selected.value === null || !online.value}
          onClick={() => selected.value !== null && send({ type: "attach", tabId: selected.value })}
        >
          Attach
        </button>
      )}
      <span class="session-status" data-testid="session-status">
        {online.value ? describeSession(s) : "disconnected from background, reconnecting…"}
      </span>
      <BgError />
    </div>
  );
}
