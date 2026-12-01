import { useEffect } from "preact/hooks";
import { send } from "../../state/bg-client";
import { drop, forward, forwardAll } from "../../state/intercept-actions";
import { intercept, selectedItem } from "../../state/intercept-state";
import { ItemPanel } from "./ItemPanel";
import { QueueList } from "./QueueList";
import { ScopeEditor } from "./ScopeEditor";

/** Mounted only while the Intercept tab is shown, so Ctrl/Cmd+D never reaches other tabs. */
function onShortcut(e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  const item = selectedItem();
  if (e.key.toLowerCase() === "d") {
    // Always swallow it here: the browser would otherwise open its bookmark dialog.
    e.preventDefault();
    if (item) drop(item);
  } else if (e.key === "Enter" && item) {
    e.preventDefault();
    forward(item, e.shiftKey);
  }
}

export function InterceptTab() {
  useEffect(() => {
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);
  const { state, queue } = intercept.value;
  const item = selectedItem();

  return (
    <div class="intercept">
      <div class="intercept-bar">
        <label>
          <input
            type="checkbox"
            data-testid="intercept-toggle"
            checked={state.requests}
            onChange={(e) => send({ type: "intercept.set", requests: e.currentTarget.checked })}
          />{" "}
          Intercept requests
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="intercept-responses-toggle"
            checked={state.responses}
            onChange={(e) =>
              send({ type: "intercept.responses", enabled: e.currentTarget.checked })
            }
          />{" "}
          Intercept responses
        </label>
        <span class="spacer" />
        <button
          type="button"
          data-testid="forward-all-button"
          disabled={queue.length === 0}
          onClick={forwardAll}
        >
          Forward all ({queue.length})
        </button>
      </div>
      <ScopeEditor />
      <div class="intercept-body">
        <QueueList />
        {item ? (
          <ItemPanel item={item} />
        ) : (
          <div class="detail-empty">
            Select a paused item. Ctrl/Cmd+Enter forwards, Ctrl/Cmd+D drops.
          </div>
        )}
      </div>
    </div>
  );
}
