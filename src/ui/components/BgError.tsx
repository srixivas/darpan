import { dismissError, lastError } from "../state/bg-client";

/** The last background error, dismissible. */
export function BgError() {
  if (lastError.value === null) return null;
  return (
    <span class="attach-error" role="alert" data-testid="bg-error">
      {lastError.value}{" "}
      <button type="button" aria-label="Dismiss error" onClick={dismissError}>
        ×
      </button>
    </span>
  );
}
