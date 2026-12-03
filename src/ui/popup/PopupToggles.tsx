import { ResponseModeRadios } from "../components/ResponseModeRadios";
import { RequestsToggle } from "../components/RequestsToggle";
import { session } from "../state/bg-client";
import { intercept } from "../state/intercept-state";
import { NoTabNote } from "../tabs/intercept/NoTabNote";
import { PANEL_FAILED_NOTE, openPanelForIntercept, panelFailed } from "./panel-guard";

/**
 * Turning interception on opens the side panel first: the popup closes on blur, and without a
 * surface left the queue would be released. `openSurface` must stay the first call (user gesture).
 */
export function PopupToggles() {
  const { state } = intercept.value;
  return (
    <div class="intercept-bar">
      <RequestsToggle onEnable={openPanelForIntercept} />
      <ResponseModeRadios
        onBeforeSend={(mode) => {
          if (mode === "all") openPanelForIntercept();
        }}
      />
      {(state.requests || state.responses) && session.value.kind !== "attached" && <NoTabNote />}
      {panelFailed.value && (
        <span class="note warn" role="alert" data-testid="popup-panel-failed">
          {PANEL_FAILED_NOTE}
        </span>
      )}
    </div>
  );
}
