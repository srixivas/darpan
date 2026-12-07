import type { Surface } from "../../shared/dto";
import { formatAriaShortcut, formatShortcutLabel, mac, type HeaderActionCtx } from "../actions";
import {
  paletteOpen,
  sheetOpen,
  toggleCommandPalette,
  toggleShortcutSheet,
} from "../state/overlay-state";
import { ActionBar } from "./ActionBar";

export function HeaderActions({ surface }: { surface: Surface }) {
  const ctx: HeaderActionCtx = {
    surface: "header",
    hostSurface: surface,
  };
  const paletteKey = formatShortcutLabel("Mod+K", mac);
  return (
    <div class="header-actions">
      <ActionBar
        surface="header"
        ctx={ctx}
        ariaLabel="Window actions"
        mode="wide"
        compact
        filter={(a) => a.status.ok}
      />
      {surface !== "popup" && (
        <>
          <button
            type="button"
            class="ghost header-util-btn"
            data-testid="command-palette-button"
            aria-label={`Command palette (${paletteKey})`}
            aria-keyshortcuts={formatAriaShortcut("Mod+K", mac)}
            aria-expanded={paletteOpen.value}
            title={`Command palette (${paletteKey})`}
            onClick={(e) => toggleCommandPalette(e.currentTarget)}
          >
            <span class="header-util-label">Commands</span>
            <kbd>{paletteKey}</kbd>
          </button>
          <button
            type="button"
            class="ghost header-util-btn"
            data-testid="shortcuts-button"
            aria-label="Keyboard shortcuts (?)"
            aria-keyshortcuts="?"
            aria-expanded={sheetOpen.value}
            title="Keyboard shortcuts (?)"
            onClick={(e) => toggleShortcutSheet(e.currentTarget)}
          >
            <span class="header-util-label">Shortcuts</span>
            <kbd>?</kbd>
          </button>
        </>
      )}
    </div>
  );
}
