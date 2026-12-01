import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { VirtualTable } from "../../components/VirtualTable";
import { clearHistory, history, loadedEntry, send } from "../../state/bg-client";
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
    else selectedId.value = null;
  }, [id, summary]);

  return (
    <div class="history">
      <div class="history-list">
        <div class="history-toolbar">
          <span>{ids.length} requests</span>
          <button type="button" onClick={clearHistory}>
            Clear
          </button>
        </div>
        <HistoryHeader />
        {ids.length === 0 ? (
          <div class="detail-empty">History is empty. Attach to a tab to capture requests.</div>
        ) : (
          <VirtualTable
            total={ids.length}
            revealIndex={id === null ? undefined : ids.indexOf(id)}
            onKeyDown={onKeyDown}
            renderRow={(i, top) => {
              const rowId = ids[i] as number;
              const entry = byId.get(rowId);
              return entry ? (
                <HistoryRow
                  key={rowId}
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
      <DetailPane entry={id === null ? undefined : detail} />
    </div>
  );
}
