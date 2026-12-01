import { signal } from "@preact/signals";
import { useEffect, useMemo } from "preact/hooks";
import { VirtualTable } from "../../components/VirtualTable";
import { clearHistory, history, loadedEntry, send, synced } from "../../state/bg-client";
import { DetailPane } from "./DetailPane";
import { HistoryHeader, HistoryRow } from "./HistoryRow";

const selectedId = signal<number | null>(null);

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

export function HistoryTab() {
  const { ids, byId } = history.value;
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
      <div class="history-list">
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
                    onSelect={() => select(rowId)}
                  />
                ) : null;
              }}
            />
          )}
        </div>
      </div>
      <DetailPane entry={id === null ? undefined : detail} />
    </div>
  );
}
