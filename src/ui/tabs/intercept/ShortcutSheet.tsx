import { sheetOpen } from "../../state/intercept-state";
import { mac } from "./intercept-keys";
import { shortcutRows } from "./shortcut";

/** Text-only list of every shortcut; also shown, read-only, in Settings. */
export function ShortcutList() {
  return (
    <dl>
      {shortcutRows(mac).map((r) => (
        <div key={r.keys} class="shortcut-row">
          <dt>
            <kbd>{r.keys}</kbd>
          </dt>
          <dd>{r.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The list as a dialog, toggled from the bar or with "?". */
export function ShortcutSheet() {
  if (!sheetOpen.value) return null;
  return (
    <div
      class="shortcut-sheet"
      role="dialog"
      aria-label="Keyboard shortcuts"
      data-testid="shortcuts-sheet"
    >
      <ShortcutList />
      <button type="button" data-testid="shortcuts-close" onClick={() => (sheetOpen.value = false)}>
        Close (Esc)
      </button>
    </div>
  );
}
