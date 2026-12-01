import type { Surface } from "../../shared/dto";
import { openSurface, sidePanelSupported } from "../state/open-surface";

export function HeaderActions({ surface }: { surface: Surface }) {
  return (
    <span class="header-actions">
      {surface !== "sidepanel" && sidePanelSupported() && (
        <button
          type="button"
          data-testid="open-sidepanel"
          title="Open side panel"
          onClick={() => openSurface("sidepanel")}
        >
          Side panel
        </button>
      )}
      {surface !== "dashboard" && (
        <button
          type="button"
          data-testid="open-dashboard"
          title="Open full dashboard"
          onClick={() => openSurface("dashboard")}
        >
          Dashboard
        </button>
      )}
    </span>
  );
}
