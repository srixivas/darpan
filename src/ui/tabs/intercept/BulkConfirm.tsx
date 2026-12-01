import { resolveBulk } from "../../state/intercept-actions";
import { bulkConfirm } from "../../state/intercept-state";

export function BulkConfirm() {
  const pending = bulkConfirm.value;
  if (!pending) return null;
  return (
    <div
      class="bulk-confirm"
      role="alertdialog"
      aria-label="Unsent edits"
      data-testid="bulk-confirm"
    >
      {pending.editedCount > 0 && <span>{pending.editedCount} item(s) have unsent edits</span>}
      {pending.elsewhereCount > 0 && (
        <span data-testid="bulk-elsewhere">
          {pending.elsewhereCount} item(s) are edited in another Darpan window; those edits will be
          lost
        </span>
      )}
      {pending.editedCount > 0 && (
        <button
          type="button"
          data-testid="bulk-forward-edited"
          onClick={() => resolveBulk("edited")}
        >
          Forward edited versions
        </button>
      )}
      <button
        type="button"
        data-testid="bulk-forward-originals"
        onClick={() => resolveBulk("originals")}
      >
        Forward originals
      </button>
      <button type="button" data-testid="bulk-cancel" onClick={() => resolveBulk("cancel")}>
        Cancel
      </button>
    </div>
  );
}
