import { resolveElsewhere } from "../../state/intercept-actions";
import { elsewhereConfirm } from "../../state/intercept-state";

export const ELSEWHERE_LABEL = "edited in another Darpan window";

/** Marks an item whose unsent edit lives in another Darpan window. */
export function EditedElsewhereMark() {
  return (
    <span
      class="edited-elsewhere"
      role="img"
      aria-label={ELSEWHERE_LABEL}
      title={ELSEWHERE_LABEL}
      data-testid="edited-elsewhere"
    >
      ✎
    </span>
  );
}

/** Asks before a forward or drop here discards the edit held by another window. */
export function ElsewhereConfirm() {
  const pending = elsewhereConfirm.value;
  if (!pending) return null;
  const forward = pending.action === "forward";
  return (
    <div
      class="bulk-confirm"
      role="alertdialog"
      aria-label="Edited in another window"
      data-testid="elsewhere-confirm"
    >
      <span>
        {forward ? "Forward the original" : "Drop this request"} (unsent edit elsewhere will be
        lost)?
      </span>
      <button
        type="button"
        data-testid="elsewhere-confirm-go"
        onClick={() => resolveElsewhere(true)}
      >
        {forward ? "Forward original" : "Drop"}
      </button>
      <button
        type="button"
        data-testid="elsewhere-confirm-cancel"
        onClick={() => resolveElsewhere(false)}
      >
        Cancel
      </button>
    </div>
  );
}
