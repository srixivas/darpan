import { send } from "../state/bg-client";
import { disableRequests } from "../state/intercept-actions";
import { intercept } from "../state/intercept-state";
import { PANEL_FAILED_NOTE, openPanelForIntercept, panelFailed } from "./panel-guard";

/**
 * Turning interception on opens the side panel first: the popup closes on blur, and without a
 * surface left the queue would be released. `openSurface` must stay the first call (user gesture).
 */
export function PopupToggles() {
  const { state } = intercept.value;
  return (
    <div class="intercept-bar">
      <label>
        <input
          type="checkbox"
          data-testid="intercept-toggle"
          checked={state.requests}
          onChange={(e) => {
            if (e.currentTarget.checked) {
              openPanelForIntercept();
              send({ type: "intercept.set", requests: true });
            } else {
              // The box follows the background's state, so it stays ticked until that arrives.
              e.currentTarget.checked = true;
              disableRequests();
            }
          }}
        />{" "}
        Intercept requests
      </label>
      <label>
        <input
          type="checkbox"
          data-testid="intercept-responses-toggle"
          checked={state.responses}
          onChange={(e) => {
            const enabled = e.currentTarget.checked;
            if (enabled) openPanelForIntercept();
            send({ type: "intercept.responses", enabled });
          }}
        />{" "}
        Intercept responses
      </label>
      {panelFailed.value && (
        <span class="note warn" role="alert" data-testid="popup-panel-failed">
          {PANEL_FAILED_NOTE}
        </span>
      )}
    </div>
  );
}
