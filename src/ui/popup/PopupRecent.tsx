import { Pill } from "../components/Pill";
import { computed } from "@preact/signals";
import type { HistorySummaryDto } from "../../shared/dto";
import { history } from "../state/bg-client";
import { stableArray } from "../state/stable-array";
import { requestEntryFocus } from "../state/focus-entry";
import {
  cancelRepeaterFocus,
  isIncognitoHandoffSource,
  requestRepeaterFocus,
} from "../state/focus-repeater";
import { openDashboard, openSurface, sidePanelSupported } from "../state/open-surface";
import { splitUrl } from "../tabs/history/columns";
import { lastEntries } from "./recent";

let previous: readonly HistorySummaryDto[] = [];
/** Only the newest rows: History traffic older than these does not re-render the popup. */
const recentRows = computed(() => {
  const { byId, ids } = history.value;
  return (previous = stableArray(previous, lastEntries(ids, byId)));
});

export function PopupRecent() {
  const recent = recentRows.value;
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
              // An incognito source never hands an entry to the dashboard (matches the panel path).
              const toDashboard = () =>
                isIncognitoHandoffSource().then((incognito) =>
                  openDashboard(
                    incognito
                      ? {}
                      : { section: "Repeater", entryId: e.id, nonce: crypto.randomUUID() },
                  ),
                );
              if (!sidePanelSupported()) {
                void toDashboard();
                return;
              }
              // First call: the side panel needs this click's user gesture.
              const opened = openSurface("sidepanel");
              const written = requestRepeaterFocus(e.id, "sidepanel");
              void opened.then((ok) => {
                if (ok) return;
                // Route the dashboard only if nothing consumed the request: never both.
                void cancelRepeaterFocus(written).then((free) => free && toDashboard());
              });
            }}
          >
            Repeater
          </button>
        </div>
      ))}
    </section>
  );
}
