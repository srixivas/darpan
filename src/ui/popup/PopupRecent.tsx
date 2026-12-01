import { Pill } from "../components/Pill";
import { history } from "../state/bg-client";
import { requestEntryFocus } from "../state/focus-entry";
import { openSurface } from "../state/open-surface";
import { splitUrl } from "../tabs/history/columns";
import { lastEntries } from "./recent";

export function PopupRecent() {
  const { byId, ids } = history.value;
  const recent = lastEntries(ids, byId);
  return (
    <section class="popup-section" aria-label="Recent requests" data-testid="popup-recent">
      <h2>Last 20 requests</h2>
      {recent.length === 0 && <p class="muted">No requests yet</p>}
      {recent.map((e) => (
        <button
          key={e.id}
          type="button"
          class="popup-row popup-recent-row"
          data-testid="popup-recent-item"
          data-id={e.id}
          title={e.url}
          onClick={() => {
            // First call: the side panel needs this click's user gesture.
            openSurface("sidepanel");
            requestEntryFocus(e.id);
          }}
        >
          <Pill kind="method" value={e.method} />
          <span class="q-url">{splitUrl(e.url).path}</span>
          <Pill
            kind="status"
            value={e}
            text={e.state === "failed" ? "failed" : (e.status ?? "…")}
          />
        </button>
      ))}
    </section>
  );
}
