import { Pill } from "../../components/Pill";
import { signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { PausedItemDto } from "../../../shared/dto";
import { dropMany, forwardMany } from "../../state/intercept-actions";
import {
  checkedIds,
  drafts,
  filterText,
  intercept,
  selectedId,
  setFilter,
} from "../../state/intercept-state";
import {
  editedElsewhere,
  filterQueue,
  isEdited,
  rangeIds,
  toggleId,
} from "../../state/intercept-store";
import { EditedElsewhereMark } from "./EditedElsewhere";

const now = signal(Date.now());
const optionId = (id: string): string => `qitem-${id.replace(/[^\w-]/g, "_")}`;

const age = (ms: number): string => {
  const s = Math.max(0, Math.round((now.value - ms) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
};

function onKeyDown(e: KeyboardEvent, ids: string[]): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  if (ids.length === 0) return;
  e.preventDefault();
  const at = selectedId.value === null ? -1 : ids.indexOf(selectedId.value);
  const next = e.key === "ArrowDown" ? Math.min(ids.length - 1, at + 1) : Math.max(0, at - 1);
  selectedId.value = ids[next] ?? null;
}

export function QueueList() {
  const anchor = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setInterval(() => (now.value = Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const queue = intercept.value.queue;
  const shown = filterQueue(queue, filterText.value);
  const ids = shown.map((i) => i.id);
  const checked = [...checkedIds.value];
  const noFilter = filterText.value.trim() === "";
  const selecting = checked.length > 0;

  function click(e: MouseEvent, item: PausedItemDto): void {
    if (e.shiftKey && anchor.current !== null) {
      checkedIds.value = new Set([...checkedIds.value, ...rangeIds(ids, anchor.current, item.id)]);
    } else if (e.ctrlKey || e.metaKey) {
      checkedIds.value = toggleId(checkedIds.value, item.id);
    }
    anchor.current = item.id;
    selectedId.value = item.id;
    // Single-key shortcuts act on the focused list.
    list.current?.focus();
  }

  return (
    <div class="queue">
      <input
        type="search"
        placeholder="Filter method, URL, type"
        aria-label="Filter queue"
        data-testid="queue-filter"
        value={filterText.value}
        onInput={(e) => setFilter(e.currentTarget.value)}
      />
      <div class="queue-actions" data-testid="queue-bulk-actions" aria-label="Queue actions">
        <button
          type="button"
          class="secondary bulk-all"
          data-testid="forward-all-button"
          disabled={queue.length === 0}
          title={
            queue.length === 0
              ? "Nothing is paused"
              : "Forward everything paused; also turns request interception off"
          }
          onClick={() =>
            forwardMany(
              queue.map((i) => i.id),
              true,
            )
          }
        >
          <span>Forward all ({queue.length})</span>
          <small>Stops request interception</small>
        </button>
        <button
          type="button"
          class="secondary"
          data-testid="forward-selected-button"
          disabled={checked.length === 0}
          title={selecting ? undefined : "Tick items first"}
          onClick={() => forwardMany(checked)}
        >
          Forward selected ({checked.length})
        </button>
        <button
          type="button"
          class="danger"
          data-testid="drop-selected-button"
          disabled={checked.length === 0}
          title={selecting ? undefined : "Tick items first"}
          onClick={() => dropMany(checked)}
        >
          Drop selected
        </button>
        <button
          type="button"
          class="secondary"
          data-testid="forward-matching-button"
          disabled={ids.length === 0 || noFilter}
          title={
            noFilter ? "Type a filter first" : ids.length === 0 ? "Nothing matches" : undefined
          }
          onClick={() => forwardMany(ids)}
        >
          Forward matching ({ids.length})
        </button>
        <button
          type="button"
          class="danger"
          data-testid="drop-matching-button"
          disabled={ids.length === 0 || noFilter}
          title={
            noFilter ? "Type a filter first" : ids.length === 0 ? "Nothing matches" : undefined
          }
          onClick={() => dropMany(ids)}
        >
          Drop matching
        </button>
      </div>
      {queue.length === 0 && <div class="detail-empty">Nothing paused</div>}
      {queue.length > 0 && shown.length === 0 && (
        <div class="detail-empty" data-testid="hidden-by-filter">
          {queue.length} paused, hidden by the filter{" "}
          <button type="button" data-testid="clear-filter" onClick={() => setFilter("")}>
            Clear filter
          </button>
        </div>
      )}
      <div
        ref={list}
        class="queue-list"
        role="listbox"
        aria-label="Paused items"
        aria-multiselectable="true"
        aria-activedescendant={selectedId.value === null ? undefined : optionId(selectedId.value)}
        tabIndex={0}
        onKeyDown={(e) => onKeyDown(e, ids)}
      >
        {shown.map((item) => (
          <div key={item.id} class="qrow" role="none">
            <input
              type="checkbox"
              aria-label={`Select ${item.method} ${item.url} for bulk action`}
              checked={checkedIds.value.has(item.id)}
              onChange={() => (checkedIds.value = toggleId(checkedIds.value, item.id))}
            />
            <div
              id={optionId(item.id)}
              role="option"
              aria-selected={
                selecting ? checkedIds.value.has(item.id) : item.id === selectedId.value
              }
              class={`qitem${item.id === selectedId.value ? " selected" : ""}`}
              data-testid="queue-item"
              data-id={item.id}
              data-stage={item.stage}
              onClick={(e) => click(e, item)}
            >
              <span class={`stage ${item.stage}`}>{item.stage === "request" ? "REQ" : "RESP"}</span>
              <Pill kind="method" value={item.method} />
              {item.status !== undefined && (
                <Pill
                  kind="status"
                  value={{ state: "complete", status: item.status }}
                  text={item.status}
                />
              )}
              <span class="q-url" title={item.url}>
                {item.url}
              </span>
              <span class="q-meta">
                {item.resourceType} · {age(item.pausedAt)}
              </span>
              {isEdited(drafts.value, item) && (
                <span role="img" aria-label="edited" title="Unsent edits">
                  ✎
                </span>
              )}
              {editedElsewhere(drafts.value, item) && <EditedElsewhereMark />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
