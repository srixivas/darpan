import { useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import { VirtualTable } from "../../components/VirtualTable";
import { clearHistory, history, loadedEntry, send, synced } from "../../state/bg-client";
import { filterInput, visibleIds } from "../../state/history-filter";
import { drawerRequested, selectedHistoryId } from "../../state/history-select";
import { DetailPane } from "./DetailPane";
import { drawerReducer } from "./drawer-state";
import { FilterBar } from "./FilterBar";
import { HistoryHeader, HistoryRow } from "./HistoryRow";

function select(id: number): void {
  selectedHistoryId.value = id;
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const ids = visibleIds.value;
  if (ids.length === 0) return;
  e.preventDefault();
  const at = selectedHistoryId.value === null ? -1 : ids.indexOf(selectedHistoryId.value);
  const next = e.key === "ArrowDown" ? Math.min(ids.length - 1, at + 1) : Math.max(0, at - 1);
  select(ids[next] as number);
  // Keep focus on the table container so it is not stranded on an unselected or unmounted row.
  if (e.target !== e.currentTarget && e.currentTarget instanceof HTMLElement) {
    e.currentTarget.focus();
  }
}

/** Chrome around the history list that sits behind the drawer. */
const OUTSIDE = ".app-header, .current-tab, .attach-bar";

export function HistoryTab({ narrow = false }: { narrow?: boolean }) {
  const { byId } = history.value;
  const ids = visibleIds.value;
  const total = history.value.ids.length;
  // Local on purpose: remounting or changing layout must not re-open a stale drawer.
  const [open, dispatch] = useReducer(drawerReducer, false);
  const listRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const closeDrawer = () => dispatch({ type: "close" });
  useEffect(() => dispatch({ type: "layout", narrow }), [narrow]);
  const hiddenRef = useRef(false);
  const wantsDrawer = drawerRequested.value;
  // Consumed once, so a later layout change cannot re-open it. Runs after the layout effect.
  useEffect(() => {
    if (!wantsDrawer) return;
    drawerRequested.value = false;
    // Another surface asked for an entry the filter hides: show it rather than a blank panel.
    if (hiddenRef.current) filterInput.value = "";
    dispatch({ type: "focus", narrow });
  }, [wantsDrawer, narrow]);
  const selected = selectedHistoryId.value;
  // The selection survives a filter that hides it (the filter may be mid-edit), but the detail
  // must not claim a row the list does not show.
  const hidden = selected !== null && byId.has(selected) && !ids.includes(selected);
  const showDrawer = narrow && open && selected !== null && !hidden;

  // The list sits behind the drawer: make it unreachable, and hand focus over and back.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !showDrawer) return;
    // aria-modal alone does not trap Tab: everything outside the drawer must be unreachable.
    const outside = [list, ...(list.closest(".app")?.querySelectorAll<HTMLElement>(OUTSIDE) ?? [])];
    for (const el of outside) el.inert = true;
    backRef.current?.focus();
    return () => {
      for (const el of outside) el.inert = false;
      list.querySelector<HTMLElement>('[role="rowgroup"]')?.focus();
    };
  }, [showDrawer]);
  const id = selectedHistoryId.value;
  const loaded = loadedEntry.value;
  const detail = id !== null && loaded?.id === id ? loaded.entry : undefined;

  const summary = id === null ? undefined : byId.get(id);
  // Fetch on selection and whenever the summary changes (e.g. the response arrived).
  useEffect(() => {
    if (id === null) return;
    if (summary) send({ type: "getEntry", id });
    // Only a synced store can say an id is gone; after a reconnect it is empty until the snapshot.
    else if (synced.value) selectedHistoryId.value = null;
  }, [id, summary, synced.value]);
  hiddenRef.current = hidden;
  const revealIndex = useMemo(() => (id === null ? undefined : ids.indexOf(id)), [id, ids]);

  return (
    <div class="history">
      <div
        class="history-list"
        ref={listRef}
        onKeyDown={(e) => {
          // "/" jumps to the filter, like most log viewers.
          if (e.key !== "/" || e.target instanceof HTMLInputElement) return;
          e.preventDefault();
          listRef.current?.querySelector<HTMLInputElement>('[data-testid="filter-input"]')?.focus();
        }}
      >
        <FilterBar />
        <div class="history-toolbar">
          <span data-testid="filter-count" role="status" aria-live="polite">
            showing {ids.length} of {total}
          </span>
          <button type="button" onClick={clearHistory}>
            Clear
          </button>
        </div>
        <div
          class="history-grid"
          role="grid"
          aria-label="HTTP history"
          aria-rowcount={ids.length + 1}
        >
          <HistoryHeader />
          {ids.length === 0 ? (
            <div class="detail-empty">
              {total === 0
                ? "History is empty. Attach to a tab to capture requests."
                : "No requests match the filter."}
            </div>
          ) : (
            <VirtualTable
              total={ids.length}
              revealIndex={revealIndex}
              onKeyDown={onKeyDown}
              renderRow={(i, top) => {
                const rowId = ids[i] as number;
                const entry = byId.get(rowId);
                return entry ? (
                  <HistoryRow
                    key={rowId}
                    index={i}
                    entry={entry}
                    top={top}
                    selected={rowId === id}
                    onSelect={() => {
                      select(rowId);
                      dispatch({ type: "select", narrow });
                    }}
                  />
                ) : null;
              }}
            />
          )}
        </div>
      </div>
      {narrow ? (
        showDrawer && (
          <div
            class="drawer"
            data-testid="detail-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Request detail"
            tabIndex={-1}
            onKeyDown={(e) => e.key === "Escape" && closeDrawer()}
          >
            <div class="drawer-bar">
              <button ref={backRef} type="button" data-testid="drawer-back" onClick={closeDrawer}>
                ← Back
              </button>
              <span class="q-url">{summary?.url}</span>
            </div>
            <DetailPane entry={detail} />
          </div>
        )
      ) : (
        <DetailPane entry={id === null || hidden ? undefined : detail} hiddenByFilter={hidden} />
      )}
    </div>
  );
}
