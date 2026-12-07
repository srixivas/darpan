import { useLayoutEffect, useRef } from "preact/hooks";
import { actionRegistry, mac, type ActionRegistry } from "../actions";
import type { Section } from "../state/nav";
import { closeShortcutSheet, sheetOpen } from "../state/overlay-state";
import { trapDialogTab } from "./focus-trap";
import { buildShortcutSheetSections } from "./shortcut-sheet-rows";

/** Read-only list of keyboard shortcuts generated from the action registry; also shown in Settings. */
export function ShortcutList({
  activeSection,
  registry = actionRegistry,
}: {
  readonly activeSection?: Section;
  readonly registry?: ActionRegistry;
}) {
  const sections = buildShortcutSheetSections(registry, mac, activeSection);
  return (
    <div class="shortcut-sections">
      {sections.map((sec) => (
        <div key={sec.id} class="shortcut-section">
          <h3 class="shortcut-section-title">{sec.title}</h3>
          <dl>
            {sec.rows.map((r) => (
              <div key={`${sec.id}:${r.keys}:${r.text}`} class="shortcut-row">
                <dt>
                  <kbd>{r.keys}</kbd>
                </dt>
                <dd>{r.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

/** Modal keyboard shortcuts dialog, available from every tab via "?" or the header button. */
export function ShortcutSheet({
  activeSection,
  registry = actionRegistry,
}: {
  readonly activeSection?: Section;
  readonly registry?: ActionRegistry;
}) {
  const open = sheetOpen.value;
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeShortcutSheet(true);
        return;
      }
      trapDialogTab(dialogRef.current, e);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  if (!open) return null;

  return (
    <div
      class="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeShortcutSheet(true);
      }}
    >
      <div
        ref={dialogRef}
        class="modal shortcut-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-sheet-title"
        data-testid="shortcuts-sheet"
        tabIndex={-1}
      >
        <div class="shortcut-sheet-header">
          <h2 id="shortcuts-sheet-title">Keyboard shortcuts</h2>
          <button
            ref={closeBtnRef}
            type="button"
            class="secondary"
            data-testid="shortcuts-close"
            onClick={() => closeShortcutSheet(true)}
          >
            Close (Esc)
          </button>
        </div>
        <ShortcutList
          {...(activeSection !== undefined ? { activeSection } : {})}
          registry={registry}
        />
      </div>
    </div>
  );
}
