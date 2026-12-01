import { activeTab } from "../state/active-tab";
import { dismissError, lastError, online, send, session } from "../state/bg-client";
import { hostOf, tabRelation } from "../state/layout";
import { describeSession } from "./attach-state";

/** Side panel / popup: acts on the browser's active tab and never switches the debugger silently. */
export function CurrentTab() {
  const tab = activeTab.value;
  const rel = tabRelation(tab, session.value);
  const off = !online.value;

  return (
    <div class="current-tab">
      <div class="active-tab" data-testid="active-tab">
        {tab ? (
          <>
            <strong class="at-title" title={tab.title}>
              {tab.title || hostOf(tab.url)}
            </strong>
            <span class="at-host">{hostOf(tab.url)}</span>
          </>
        ) : (
          <span class="at-host">
            {rel.kind === "elsewhere"
              ? `Attached to ${rel.title}`
              : "No debuggable tab is active"}
          </span>
        )}
      </div>
      <div class="current-tab-actions">
        {rel.kind === "free" && tab && (
          <button
            type="button"
            class="primary"
            data-testid="attach-this-tab"
            disabled={off}
            onClick={() => send({ type: "attach", tabId: tab.id })}
          >
            Attach to this tab
          </button>
        )}
        {(rel.kind === "here" || rel.kind === "elsewhere") && (
          <button
            type="button"
            data-testid="detach-button"
            disabled={off}
            onClick={() => send({ type: "detach" })}
          >
            Detach
          </button>
        )}
        <span class="session-status" data-testid="session-status">
          {off ? "disconnected from background, reconnecting…" : describeSession(session.value)}
        </span>
      </div>
      {rel.kind === "elsewhere" && tab && (
        <div class="switch-banner" role="status" data-testid="switch-tab-banner">
          <span>Attached to {rel.title} — switch to this tab?</span>
          <button
            type="button"
            class="primary"
            data-testid="switch-tab-button"
            disabled={off}
            onClick={() => send({ type: "attach", tabId: tab.id })}
          >
            Switch
          </button>
        </div>
      )}
      {lastError.value !== null && (
        <span class="attach-error" role="alert" data-testid="bg-error">
          {lastError.value}{" "}
          <button type="button" aria-label="Dismiss error" onClick={dismissError}>
            ×
          </button>
        </span>
      )}
    </div>
  );
}
