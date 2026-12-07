import { computed } from "@preact/signals";
import type { HistorySummaryDto } from "../../shared/dto";
import { openRecentEntryInRepeater, type PopupRecentActionCtx } from "../actions";
import { ActionMenu } from "../components/ActionMenu";
import { Pill } from "../components/Pill";
import { useContextMenu } from "../components/use-context-menu";
import { history } from "../state/bg-client";
import { requestEntryFocus } from "../state/focus-entry";
import { openSurface } from "../state/open-surface";
import { stableArray } from "../state/stable-array";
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
  const recentMenu = useContextMenu<number>();
  const menuSummary =
    recentMenu.menu !== null ? history.value.byId.get(recentMenu.menu.data) : undefined;
  const menuCtx: PopupRecentActionCtx | null = menuSummary
    ? { surface: "popup-recent", summary: menuSummary }
    : null;

  return (
    <section class="popup-section" aria-label="Recent requests" data-testid="popup-recent">
      <h2>Last 20 requests</h2>
      {recent.length === 0 && <p class="muted">No requests yet</p>}
      {recent.map((e) => (
        <div
          key={e.id}
          class="popup-row"
          data-testid="popup-recent-item"
          data-id={e.id}
          onContextMenu={(ev) => {
            const origin = ev.currentTarget.querySelector<HTMLElement>(".popup-recent-main");
            recentMenu.handleContextMenu(e.id, ev, { origin, allowSelection: true });
          }}
          onKeyDown={(ev) => recentMenu.handleKeyDown(e.id, ev, { allowSelection: true })}
        >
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
            onClick={() => openRecentEntryInRepeater(e.id)}
          >
            Repeater
          </button>
        </div>
      ))}
      {recentMenu.menu && menuCtx && (
        <ActionMenu
          surface="popup-recent"
          ctx={menuCtx}
          anchor={recentMenu.menu.anchor}
          ariaLabel="Recent request actions"
          testId="popup-recent-context-menu"
          returnFocusTo={recentMenu.menu.origin}
          onClose={recentMenu.close}
        />
      )}
    </section>
  );
}
