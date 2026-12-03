import { send, dismissError, lastError } from "../state/bg-client";
import { intercept } from "../state/intercept-state";

/** The last background error, dismissible, and the notice that interception paused unattended. */
export function BgError() {
  const notice = intercept.value.state.notice;
  return (
    <>
      {notice !== undefined && (
        <span class="attach-error" role="status" data-testid="intercept-notice">
          {notice}{" "}
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => send({ type: "notice.dismiss" })}
          >
            ×
          </button>
        </span>
      )}
      {lastError.value !== null && (
        <span class="attach-error" role="alert" data-testid="bg-error">
          {lastError.value}{" "}
          <button type="button" aria-label="Dismiss error" onClick={dismissError}>
            ×
          </button>
        </span>
      )}
    </>
  );
}
