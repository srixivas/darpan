import { online, send, session } from "../../state/bg-client";
import { disableRequests, forwardMany } from "../../state/intercept-actions";
import { intercept, sheetOpen } from "../../state/intercept-state";
import { NoTabNote } from "./NoTabNote";

export function InterceptBar() {
  const { state, queue } = intercept.value;
  const detached = session.value.kind !== "attached";
  return (
    <div class="intercept-bar">
      <label>
        <input
          type="checkbox"
          data-testid="intercept-toggle"
          disabled={!online.value}
          checked={state.requests}
          onChange={(e) => {
            if (e.currentTarget.checked) send({ type: "intercept.set", requests: true });
            else {
              // The box follows the background's state, so a cancelled confirm leaves it ticked.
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
          disabled={!online.value}
          checked={state.responses}
          onChange={(e) => send({ type: "intercept.responses", enabled: e.currentTarget.checked })}
        />{" "}
        Intercept responses
      </label>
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
