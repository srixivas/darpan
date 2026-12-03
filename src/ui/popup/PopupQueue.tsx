import { Pill } from "../components/Pill";
import { drop, forward } from "../state/intercept-actions";
import { openSurface } from "../state/open-surface";
import { autoSelectedAt, drafts, intercept, selectedId } from "../state/intercept-state";
import { editedElsewhere } from "../state/intercept-store";
import { BulkConfirm } from "../tabs/intercept/BulkConfirm";
import { EditedElsewhereMark, ElsewhereConfirm } from "../tabs/intercept/EditedElsewhere";
import { QueueFullBanner } from "../tabs/intercept/QueueFullBanner";
import { mac } from "../tabs/intercept/intercept-keys";
import { ariaShortcut, shortcutLabel } from "../tabs/intercept/shortcut";

export const POPUP_QUEUE_MAX = 5;

export function PopupQueue() {
  const queue = intercept.value.queue;
  // The popup is sent only the first rows plus the total.
  const total = intercept.value.total ?? queue.length;
  const visible = queue.slice(0, POPUP_QUEUE_MAX);
  function selectRow(id: string): void {
    selectedId.value = id;
    autoSelectedAt.value = 0;
  }
  function onRowKeyDown(e: KeyboardEvent, index: number): void {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.max(
        0,
        Math.min(visible.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)),
      );
      document
        .querySelector<HTMLElement>(`[data-testid="popup-queue-item"][data-index="${next}"]`)
        ?.focus();
    } else if (e.key === "Enter" && e.target === e.currentTarget) {
      e.preventDefault();
      const item = visible[index];
      if (item) selectRow(item.id);
    }
  }
  return (
    <section class="popup-section" aria-label="Paused items" data-testid="popup-queue">
      <h2>
        Paused{" "}
        <span class="count-badge" data-testid="popup-pending-count">
          {total}
        </span>
      </h2>
      <QueueFullBanner />
      <BulkConfirm />
      <ElsewhereConfirm />
      {total === 0 && <p class="muted">Nothing paused</p>}
      {visible.map((item, index) => (
        <div
          key={item.id}
          class={`popup-row${item.id === selectedId.value ? " selected" : ""}`}
          role="group"
          aria-label={`${item.method} ${item.url}${item.id === selectedId.value ? ", selected" : ""}`}
          tabIndex={index === 0 ? 0 : -1}
          data-testid="popup-queue-item"
          data-index={index}
          data-id={item.id}
          onClick={() => selectRow(item.id)}
          onKeyDown={(e) => onRowKeyDown(e, index)}
        >
          <span class={`stage ${item.stage}`}>{item.stage === "request" ? "REQ" : "RESP"}</span>
          <Pill kind="method" value={item.method} />
          <span class="q-url" title={item.url}>
            {item.url}
          </span>
          {editedElsewhere(drafts.value, item) && <EditedElsewhereMark />}
          <button
            type="button"
            data-testid="popup-forward"
            aria-keyshortcuts={ariaShortcut("forward", mac)}
            onClick={() => forward(item)}
          >
            Forward <kbd>{shortcutLabel("forward", mac)}</kbd>
          </button>
          <button
            type="button"
            data-testid="popup-drop"
            aria-keyshortcuts={ariaShortcut("drop", mac)}
            onClick={() => drop(item)}
          >
            Drop <kbd>{shortcutLabel("drop", mac)}</kbd>
          </button>
        </div>
      ))}
      {total > POPUP_QUEUE_MAX && (
        <p class="muted">
          +{total - POPUP_QUEUE_MAX} more.{" "}
          <button
            type="button"
            data-testid="popup-open-queue"
            onClick={() => void openSurface("sidepanel")}
          >
            Open full queue in side panel
          </button>
        </p>
      )}
    </section>
  );
}
