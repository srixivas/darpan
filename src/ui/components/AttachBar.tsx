import { useEffect } from "preact/hooks";
import { online, send, session } from "../state/bg-client";
import {
  selectedTab as selected,
  tabOptions as options,
  watchTabs,
  refreshTabs,
} from "../state/attach-tabs";
import { describeSession } from "./attach-state";
import { BgError } from "./BgError";

export function AttachBar() {
  useEffect(() => watchTabs(), []);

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
