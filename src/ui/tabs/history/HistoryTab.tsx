import { useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import { VirtualTable } from "../../components/VirtualTable";
import { clearHistory, history, loadedEntry, send, synced } from "../../state/bg-client";
import { drawerRequested, selectedHistoryId } from "../../state/history-select";
import { DetailPane } from "./DetailPane";
import { drawerReducer } from "./drawer-state";
import { HistoryHeader, HistoryRow } from "./HistoryRow";

const selectedId = selectedHistoryId;

function select(id: number): void {
  selectedId.value = id;
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const { ids } = history.value;
  if (ids.length === 0) return;
  e.preventDefault();
  const at = selectedId.value === null ? -1 : ids.indexOf(selectedId.value);
  const next = e.key === "ArrowDown" ? Math.min(ids.length - 1, at + 1) : Math.max(0, at - 1);
  select(ids[next] as number);
}

export function HistoryTab({ narrow = false }: { narrow?: boolean }) {
  const { ids, byId } = history.value;
  // Local on purpose: remounting or changing layout must not re-open a stale drawer.
  const [open, dispatch] = useReducer(drawerReducer, false);
  const listRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const closeDrawer = () => dispatch({ type: "close" });
  useEffect(() => dispatch({ type: "layout", narrow }), [narrow]);
  const wantsDrawer = drawerRequested.value;
  // Consumed once, so a later layout change cannot re-open it. Runs after the layout effect.
  useEffect(() => {
    if (!wantsDrawer) return;
    drawerRequested.value = false;
    dispatch({ type: "focus", narrow });
  }, [wantsDrawer, narrow]);
  const showDrawer = narrow && open && selectedId.value !== null;

  // The list sits behind the drawer: make it unreachable, and hand focus over and back.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !showDrawer) return;
    list.inert = true;
    backRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeDrawer();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      list.inert = false;
      list.querySelector<HTMLElement>('[role="rowgroup"]')?.focus();
    };
  }, [showDrawer]);
  const id = selectedId.value;
  const loaded = loadedEntry.value;
  const detail = id !== null && loaded?.id === id ? loaded.entry : undefined;

  const summary = id === null ? undefined : byId.get(id);
  // Fetch on selection and whenever the summary changes (e.g. the response arrived).
  useEffect(() => {
    if (id === null) return;
    if (summary) send({ type: "getEntry", id });
    // Only a synced store can say an id is gone; after a reconnect it is empty until the snapshot.
    else if (synced.value) selectedId.value = null;
  }, [id, summary, synced.value]);
  const revealIndex = useMemo(() => (id === null ? undefined : ids.indexOf(id)), [id, ids]);

  return (
    <div class="history">
      <div class="history-list" ref={listRef}>
        <div class="history-toolbar">
          <span>{ids.length} requests</span>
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
            <div class="detail-empty">History is empty. Attach to a tab to capture requests.</div>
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
        <DetailPane entry={id === null ? undefined : detail} />
      )}
    </div>
  );
}
