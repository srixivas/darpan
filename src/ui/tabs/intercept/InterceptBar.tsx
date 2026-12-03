import { ResponseModeRadios } from "../../components/ResponseModeRadios";
import { RequestsToggle } from "../../components/RequestsToggle";
import { session } from "../../state/bg-client";
import { intercept, sheetOpen } from "../../state/intercept-state";
import { NoTabNote } from "./NoTabNote";

export function InterceptBar() {
  const { state } = intercept.value;
  const detached = session.value.kind !== "attached";
  return (
    <div class="intercept-bar">
      <div class="intercept-settings" data-testid="intercept-settings">
        <RequestsToggle />
        <ResponseModeRadios />
        {(state.requests || state.responses) && detached && <NoTabNote />}
      </div>
      <button
        class="secondary"
        type="button"
        data-testid="shortcuts-button"
        aria-expanded={sheetOpen.value}
        onClick={() => (sheetOpen.value = !sheetOpen.value)}
      >
        Shortcuts (?)
      </button>
    </div>
  );
}
