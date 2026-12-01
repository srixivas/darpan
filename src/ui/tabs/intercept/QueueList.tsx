import { useRef } from "preact/hooks";
import type { PausedItemDto } from "../../../shared/dto";
import { bulk } from "../../state/intercept-actions";
import { checkedIds, drafts, filterText, intercept, selectedId } from "../../state/intercept-state";
import { filterQueue, isEdited, rangeIds, toggleId } from "../../state/intercept-store";

const age = (ms: number): string => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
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
  const queue = intercept.value.queue;
  const shown = filterQueue(queue, filterText.value);
  const ids = shown.map((i) => i.id);
  const checked = [...checkedIds.value];

  function click(e: MouseEvent, item: PausedItemDto): void {
    if (e.shiftKey && anchor.current !== null) {
      checkedIds.value = new Set([...checkedIds.value, ...rangeIds(ids, anchor.current, item.id)]);
    } else if (e.ctrlKey || e.metaKey) {
      checkedIds.value = toggleId(checkedIds.value, item.id);
    }
    anchor.current = item.id;
    selectedId.value = item.id;
  }

  return (
    <div class="queue">
      <input
        type="search"
        placeholder="Filter method, URL, type"
        aria-label="Filter queue"
        data-testid="queue-filter"
        value={filterText.value}
        onInput={(e) => (filterText.value = e.currentTarget.value)}
      />
      <div class="queue-actions">
        <button
          type="button"
          data-testid="forward-selected-button"
          disabled={checked.length === 0}
          onClick={() => bulk("forwardMany", checked)}
        >
          Forward selected ({checked.length})
        </button>
        <button
          type="button"
          data-testid="drop-selected-button"
          disabled={checked.length === 0}
          onClick={() => bulk("dropMany", checked)}
        >
          Drop selected
        </button>
        <button
          type="button"
          data-testid="forward-matching-button"
          disabled={ids.length === 0 || filterText.value.trim() === ""}
          onClick={() => bulk("forwardMany", ids)}
        >
          Forward matching ({ids.length})
        </button>
        <button
          type="button"
          data-testid="drop-matching-button"
          disabled={ids.length === 0 || filterText.value.trim() === ""}
          onClick={() => bulk("dropMany", ids)}
        >
          Drop matching
        </button>
      </div>
      <div
        class="queue-list"
        role="listbox"
        aria-label="Paused items"
        aria-multiselectable="true"
        tabIndex={0}
        onKeyDown={(e) => onKeyDown(e, ids)}
      >
        {shown.length === 0 && <div class="detail-empty">Nothing paused</div>}
        {shown.map((item) => (
          <div
            key={item.id}
            role="option"
            aria-selected={item.id === selectedId.value}
            class={`qitem${item.id === selectedId.value ? " selected" : ""}`}
            data-testid="queue-item"
            data-id={item.id}
            data-stage={item.stage}
            onClick={(e) => click(e, item)}
          >
            <input
              type="checkbox"
              aria-label="Select for bulk action"
              checked={checkedIds.value.has(item.id)}
              onClick={(e) => e.stopPropagation()}
              onChange={() => (checkedIds.value = toggleId(checkedIds.value, item.id))}
            />
            <span class={`stage ${item.stage}`}>{item.stage === "request" ? "REQ" : "RESP"}</span>
            <span class="q-method">{item.method}</span>
            {item.status !== undefined && <span class="q-status">{item.status}</span>}
            <span class="q-url" title={item.url}>
              {item.url}
            </span>
            <span class="q-meta">
              {item.resourceType} · {age(item.pausedAt)}
              {isEdited(drafts.value, item) ? " · ✎" : ""}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
