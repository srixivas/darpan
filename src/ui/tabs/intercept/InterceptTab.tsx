import { useEffect } from "preact/hooks";
import { send } from "../../state/bg-client";
import { drop, forward, forwardMany } from "../../state/intercept-actions";
import { autoSelectedAt, intercept, selectedItem } from "../../state/intercept-state";
import { BulkConfirm } from "./BulkConfirm";
import { ItemPanel } from "./ItemPanel";
import { QueueList } from "./QueueList";
import { ResultsPanel } from "./ResultsPanel";
import { ScopeEditor } from "./ScopeEditor";
import { decide, isMacPlatform, isQuiet, type KeyContext } from "./shortcut";

const mac = isMacPlatform(navigator.platform);

/** Registered only while the Intercept tab is mounted, so Ctrl/Cmd+D never leaks to other tabs. */
function onShortcut(e: KeyboardEvent): void {
  const t = e.target instanceof Element ? e.target : document.body;
  const ctx: KeyContext = {
    isField: t.matches("input, textarea, select"),
    inRawEditor: t.closest(".raw-editor") !== null,
    inPanel: t.closest(".intercept") !== null,
    isBody: t === document.body,
  };
  const { action, swallow } = decide(e, ctx, mac);
  // The browser would open its bookmark dialog for Ctrl/Cmd+D.
  if (swallow) e.preventDefault();
  if (!action) return;
  const item = selectedItem();
  if (!item || isQuiet(Date.now(), autoSelectedAt.value)) return;
  e.preventDefault();
  if (action === "drop") drop(item);
  else forward(item, action === "forwardIntercept");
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
      <BulkConfirm />
      <ResultsPanel />
      <ScopeEditor />
      <div class="intercept-body">
        <QueueList />
        {item ? (
          <ItemPanel key={item.id} item={item} />
        ) : (
          <div class="detail-empty">
            Select a paused item. Ctrl/Cmd+Enter forwards, Ctrl/Cmd+D drops.
          </div>
        )}
      </div>
    </div>
  );
}
