import { PluginStatus } from "../plugins";
import { send, dismissError, lastError, session } from "../state/bg-client";
import { intercept } from "../state/intercept-state";

/** The last background error, dismissible, and the notice that interception paused unattended. */
export function BgError() {
  const notice = intercept.value.state.notice;
  const s = session.value;
  // Banner dismissed, DevTools or a discard: the tab is still there, so offer to attach again.
  const reattach = s.kind === "detached" && s.tabId !== undefined ? s.tabId : undefined;
  return (
    <>
      {reattach !== undefined && (
        <button
          type="button"
          data-testid="reattach"
          onClick={() => send({ type: "attach", tabId: reattach })}
        >
          Reattach
        </button>
      )}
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
      <PluginStatus onDismiss={send} />
    </>
  );
}
