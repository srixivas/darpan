import { signal } from "@preact/signals";
import { openSurface } from "../state/open-surface";

export const PANEL_FAILED_NOTE =
  "Side panel couldn't open — keep this popup open while intercepting.";

/** True when the side panel could not be opened for the last interception toggle. */
export const panelFailed = signal(false);

/** Must be the first call in the click handler (see `openSurface`). */
export function openPanelForIntercept(): void {
  void openSurface("sidepanel").then((ok) => (panelFailed.value = !ok));
}
