import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { PausedItemDto } from "../../../shared/dto";
import { FORWARD_ALL_ACTION_ID, type InterceptQueueActionCtx } from "../../actions";
import { ActionBar } from "../../components/ActionBar";
import { ActionButton } from "../../components/ActionButton";
import { nextView, type ViewState } from "../../components/virtual-window";
import { noteUserSelection } from "../../state/action-guard";
import { checkedIds, filterText, selectedId, setFilter } from "../../state/intercept-state";
import { rangeIds, toggleId } from "../../state/intercept-store";
import { liveQueue, shownIds, shownQueue } from "../../state/queue-view";
import { now } from "./Age";
import { optionId, QueueRow } from "./QueueRow";
import { queueWindow, QUEUE_ROW_HEIGHT, revealOffset } from "./queue-window";

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const ids = shownIds.peek();
  if (ids.length === 0) return;
  e.preventDefault();
  const at = selectedId.value === null ? -1 : ids.indexOf(selectedId.value);
  const next = e.key === "ArrowDown" ? Math.min(ids.length - 1, at + 1) : Math.max(0, at - 1);
  noteUserSelection();
  selectedId.value = ids[next] ?? null;
}

const toggleChecked = (id: string): void => {
  checkedIds.value = toggleId(checkedIds.value, id);
};

export function QueueList() {
  const anchor = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ViewState>({ scrollTop: 0, height: 400 });
  useEffect(() => {
    // A hidden window has nobody to read the ages.
    const t = setInterval(() => {
      if (document.visibilityState === "visible") now.value = Date.now();
    }, 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => setView((prev) => nextView(prev, el.scrollTop, el.clientHeight));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, []);
  const total = liveQueue.value.length;
  const shown = shownQueue.value;
  const checked = checkedIds.value;
  const selecting = checked.size > 0;
  const selected = selectedId.value;
  const selectedIndex = selected === null ? -1 : shown.findIndex((i) => i.id === selected);

  const queueCtx: InterceptQueueActionCtx = {
    surface: "intercept-queue",
    totalCount: total,
    allIds: () => liveQueue.peek().map((i) => i.id),
    selectedIds: [...checked],
    matchingIds: shownIds.value,
    filterText: filterText.value,
  };

  // Keyboard moves must not leave the selection scrolled out of the rendered window.
  useEffect(() => {
    const el = list.current;
    if (!el || selectedIndex < 0) return;
    const top = revealOffset(selectedIndex, el.scrollTop, el.clientHeight);
    if (top !== el.scrollTop) el.scrollTop = top;
  }, [selectedIndex]);

  const pick = useRef<(e: MouseEvent, item: PausedItemDto) => void>(() => undefined);
  pick.current = (e, item) => {
    if (e.shiftKey && anchor.current !== null) {
      checkedIds.value = new Set([
        ...checkedIds.value,
        ...rangeIds(shownIds.peek(), anchor.current, item.id),
      ]);
    } else if (e.ctrlKey || e.metaKey) {
      checkedIds.value = toggleId(checkedIds.value, item.id);
    }
    anchor.current = item.id;
    noteUserSelection();
    selectedId.value = item.id;
    // Single-key shortcuts act on the focused list.
    list.current?.focus();
  };
  // Stable identity, so memoized rows are not re-rendered by a new callback.
  const onPick = useCallback((e: MouseEvent, item: PausedItemDto) => pick.current(e, item), []);
  const { start, end } = queueWindow(shown.length, view.scrollTop, view.height);
  const rows = shown.slice(start, end).map((item, i) => ({ item, index: start + i }));
  // The selected row stays mounted (and so aria-activedescendant valid) even when scrolled away.
  const picked = shown[selectedIndex];
  if (picked && (selectedIndex < start || selectedIndex >= end)) {
    rows.push({ item: picked, index: selectedIndex });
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
      <ActionBar
        surface="intercept-queue"
        ctx={queueCtx}
        ariaLabel="Queue actions"
        testId="queue-bulk-actions"
        className="queue-actions"
        compact
        pinnedIds={[FORWARD_ALL_ACTION_ID]}
        renderAction={(action, props) =>
          action.id === FORWARD_ALL_ACTION_ID ? (
            <ActionButton
              key={action.id}
              actionId={action.id}
              ctx={queueCtx}
              className="bulk-all"
              tabIndex={props.tabIndex}
              showShortcutBadge={false}
            >
              <span>Forward all ({total})</span>
              <small>Stops request interception</small>
            </ActionButton>
          ) : undefined
        }
      />
      {total === 0 && <div class="detail-empty">Nothing paused</div>}
      {total > 0 && shown.length === 0 && (
        <div class="detail-empty" data-testid="hidden-by-filter">
          {total} paused, hidden by the filter{" "}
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
        aria-activedescendant={
          selected !== null && selectedIndex >= 0 ? optionId(selected) : undefined
        }
        tabIndex={0}
        onKeyDown={onKeyDown}
      >
        <div class="queue-spacer" style={{ height: `${shown.length * QUEUE_ROW_HEIGHT}px` }}>
          {rows.map(({ item, index }) => (
            <QueueRow
              key={item.id}
              item={item}
              index={index}
              size={shown.length}
              selected={item.id === selected}
              checked={checked.has(item.id)}
              selecting={selecting}
              onPick={onPick}
              onToggle={toggleChecked}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
