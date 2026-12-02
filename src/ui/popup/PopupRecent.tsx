import { Pill } from "../components/Pill";
import { history } from "../state/bg-client";
import { requestEntryFocus } from "../state/focus-entry";
import { requestRepeaterFocus } from "../state/focus-repeater";
import { openSurface, sidePanelSupported } from "../state/open-surface";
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
        <div key={e.id} class="popup-row" data-testid="popup-recent-item" data-id={e.id}>
          <button
            type="button"
            class="popup-recent-main"
            title={e.url}
            onClick={() => {
              // First call: the side panel needs this click's user gesture.
              void openSurface("sidepanel");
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
          <button
            type="button"
            class="popup-repeater-btn"
            data-testid="popup-repeater"
            title="Open in Repeater"
            onClick={() => {
              const target = sidePanelSupported() ? "sidepanel" : "dashboard";
              void openSurface(target).then((ok) => {
                if (!ok && target === "sidepanel") {
                  requestRepeaterFocus(e.id, "dashboard");
                  void openSurface("dashboard");
                }
              });
              requestRepeaterFocus(e.id, target);
            }}
          >
            Repeater
          </button>
        </div>
      ))}
    </section>
  );
}
