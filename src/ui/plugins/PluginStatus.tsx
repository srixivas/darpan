import type { UiToBg } from "../../shared/messages";
import { dismissUiPluginErrors, pluginErrors } from "./state";

/** Surfaces plugin errors in UI state when non-empty; renders nothing when empty. */
export function PluginStatus({ onDismiss }: { onDismiss: (msg: UiToBg) => boolean }) {
  const errors = pluginErrors.value;
  if (errors.length === 0) return null;
  const latest = errors[errors.length - 1];
  if (!latest) return null;
  const summary =
    errors.length === 1
      ? `Plugin "${latest.pluginId}" failed: ${latest.message}`
      : `${errors.length} plugin errors (latest: "${latest.pluginId}": ${latest.message})`;
  return (
    <span class="attach-error" role="status" data-testid="plugin-errors">
      {summary}{" "}
      <button
        type="button"
        aria-label="Dismiss plugin errors"
        onClick={() => {
          dismissUiPluginErrors();
          onDismiss({ type: "plugins.dismissErrors" });
        }}
      >
        ×
      </button>
    </span>
  );
}
