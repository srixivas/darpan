import { ResponseModeRadios } from "../../components/ResponseModeRadios";
import { RequestsToggle } from "../../components/RequestsToggle";
import { session } from "../../state/bg-client";
import { intercept } from "../../state/intercept-state";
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
    </div>
  );
}
