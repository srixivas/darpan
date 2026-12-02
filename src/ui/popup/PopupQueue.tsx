import { Pill } from "../components/Pill";
import { drop, forward } from "../state/intercept-actions";
import { drafts, intercept, selectedId } from "../state/intercept-state";
import { editedElsewhere } from "../state/intercept-store";
import { BulkConfirm } from "../tabs/intercept/BulkConfirm";
import { EditedElsewhereMark, ElsewhereConfirm } from "../tabs/intercept/EditedElsewhere";
import { QueueFullBanner } from "../tabs/intercept/QueueFullBanner";
import { mac } from "../tabs/intercept/intercept-keys";
import { ariaShortcut, shortcutLabel } from "../tabs/intercept/shortcut";

export const POPUP_QUEUE_MAX = 5;

export function PopupQueue() {
  const queue = intercept.value.queue;
  return (
    <section class="popup-section" aria-label="Paused items" data-testid="popup-queue">
      <h2>
        Paused{" "}
        <span class="count-badge" data-testid="popup-pending-count">
          {queue.length}
        </span>
      </h2>
      <QueueFullBanner />
      <BulkConfirm />
      <ElsewhereConfirm />
      {queue.length === 0 && <p class="muted">Nothing paused</p>}
      {queue.slice(0, POPUP_QUEUE_MAX).map((item) => (
        <div
          key={item.id}
          class={`popup-row${item.id === selectedId.value ? " selected" : ""}`}
          data-testid="popup-queue-item"
          data-id={item.id}
          onClick={() => (selectedId.value = item.id)}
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
      {queue.length > POPUP_QUEUE_MAX && (
        <p class="muted">+{queue.length - POPUP_QUEUE_MAX} more in the side panel</p>
      )}
    </section>
  );
}
