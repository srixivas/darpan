import { online, send } from "../state/bg-client";
import { disableRequests } from "../state/intercept-actions";
import {
  beginEnable,
  enablePending,
  enableTimedOut,
  intercept,
  requestsBusy,
  requestsWanted,
} from "../state/intercept-state";

const BUSY_LABEL = { enabling: "Enabling…", disabling: "Disabling…" } as const;

/** The "Intercept requests" checkbox, shared by the Intercept tab and the popup. */
export function RequestsToggle({ onEnable }: { onEnable?: () => void }) {
  const { state } = intercept.value;
  const busy = requestsBusy(state);
  const note =
    state.requestsPhase === "enabling" || state.requestsPhase === "disabling"
      ? BUSY_LABEL[state.requestsPhase]
      : enablePending.value
        ? BUSY_LABEL.enabling
        : null;
  return (
    <>
      <label aria-busy={busy}>
        <input
          type="checkbox"
          data-testid="intercept-toggle"
          disabled={!online.value || busy}
          checked={requestsWanted(state)}
          onChange={(e) => {
            if (e.currentTarget.checked) {
              onEnable?.();
              beginEnable();
              send({ type: "intercept.set", requests: true });
            } else {
              // The box follows the background's state, so a cancelled confirm leaves it ticked.
              e.currentTarget.checked = true;
              disableRequests();
            }
          }}
        />{" "}
        Intercept requests
      </label>
      {note !== null && (
        <span class="note" role="status" data-testid="intercept-busy">
          {note}
        </span>
      )}
      {enableTimedOut.value && state.requestsPhase === "off" && (
        <span class="note warn" role="alert" data-testid="intercept-no-reply">
          No reply from the background; try again
        </span>
      )}
      {state.requestsPhase === "on" && state.uncovered > 0 && (
        <span class="note warn" aria-live="polite" data-testid="intercept-uncovered">
          Intercepting · {state.uncovered} {state.uncovered === 1 ? "frame" : "frames"} not covered
        </span>
      )}
      {state.requestsError !== undefined && state.requestsPhase === "off" && (
        <span class="note warn" role="alert" data-testid="intercept-error">
          Could not enable interception: {state.requestsError}
        </span>
      )}
    </>
  );
}
