import { ResponseModeRadios } from "../../components/ResponseModeRadios";
import { RequestsToggle } from "../../components/RequestsToggle";
import { session } from "../../state/bg-client";
import { forwardMany } from "../../state/intercept-actions";
import { intercept, sheetOpen } from "../../state/intercept-state";
import { NoTabNote } from "./NoTabNote";

export function InterceptBar() {
  const { state, queue } = intercept.value;
  const detached = session.value.kind !== "attached";
  return (
    <div class="intercept-bar">
      <RequestsToggle />
      <ResponseModeRadios />
      {(state.requests || state.responses) && detached && <NoTabNote />}
      <span class="spacer" />
      <button
        type="button"
        data-testid="shortcuts-button"
        aria-expanded={sheetOpen.value}
        onClick={() => (sheetOpen.value = !sheetOpen.value)}
      >
        Shortcuts (?)
      </button>
      <button
        type="button"
        data-testid="forward-all-button"
        disabled={queue.length === 0}
        title={
          queue.length === 0
            ? "Nothing is paused"
            : "Forward everything paused; also turns request interception off"
        }
        onClick={() =>
          forwardMany(
            queue.map((i) => i.id),
            true,
          )
        }
      >
        Forward all ({queue.length})
      </button>
    </div>
  );
}
