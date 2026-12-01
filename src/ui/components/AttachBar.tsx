import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { dismissError, lastError, online, send, session } from "../state/bg-client";
import { describeSession } from "./attach-state";

type TabOption = { id: number; label: string };

const options = signal<TabOption[]>([]);
const selected = signal<number | null>(null);

async function refreshTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({});
  options.value = tabs.flatMap((t) => {
    const url = t.url ?? "";
    if (t.id === undefined || !/^https?:/.test(url)) return [];
    return [{ id: t.id, label: `${t.title || url} — ${url}` }];
  });
  if (!options.value.some((o) => o.id === selected.value))
    selected.value = options.value[0]?.id ?? null;
}

export function AttachBar() {
  useEffect(() => {
    void refreshTabs();
    const onFocus = () => void refreshTabs();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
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
      {lastError.value !== null && (
        <span class="attach-error" role="alert" data-testid="bg-error">
          {lastError.value}{" "}
          <button type="button" aria-label="Dismiss error" onClick={dismissError}>
            ×
          </button>
        </span>
      )}
    </div>
  );
}
