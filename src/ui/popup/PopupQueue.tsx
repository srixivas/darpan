import { DROP_ACTION_ID, FORWARD_ACTION_ID, type PopupQueueActionCtx } from "../actions";
import { ActionBar } from "../components/ActionBar";
import { ActionButton } from "../components/ActionButton";
import { Pill } from "../components/Pill";
import { noteUserSelection } from "../state/action-guard";
import { autoSelectedAt, drafts, selectedId } from "../state/intercept-state";
import { editedElsewhere } from "../state/intercept-store";
import { openSurface } from "../state/open-surface";
import { POPUP_QUEUE_MAX, popupRows, popupTotal } from "../state/queue-view";
import { BulkConfirm } from "../tabs/intercept/BulkConfirm";
import { EditedElsewhereMark, ElsewhereConfirm } from "../tabs/intercept/EditedElsewhere";
import { QueueFullBanner } from "../tabs/intercept/QueueFullBanner";

export function PopupQueue() {
  const visible = popupRows.value;
  const total = popupTotal.value;
  function selectRow(id: string): void {
    noteUserSelection();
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
      {visible.map((item, index) => {
        const popupCtx: PopupQueueActionCtx = {
          surface: "popup-queue",
          item,
          canAct: true,
        };
        return (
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
            {editedElsewhere(drafts.peek(), item) && <EditedElsewhereMark />}
            <ActionBar
              surface="popup-queue"
              ctx={popupCtx}
              ariaLabel={`Actions for ${item.method} ${item.url}`}
              mode="wide"
              compact
              renderAction={(action, props) => (
                <ActionButton
                  key={action.id}
                  actionId={action.id}
                  ctx={popupCtx}
                  tabIndex={props.tabIndex}
                  showShortcutBadge={false}
                  {...(action.id === FORWARD_ACTION_ID
                    ? { testId: "popup-forward" }
                    : action.id === DROP_ACTION_ID
                      ? { testId: "popup-drop" }
                      : {})}
                />
              )}
            />
          </div>
        );
      })}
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
