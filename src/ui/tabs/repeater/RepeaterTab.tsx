import { useEffect, useState } from "preact/hooks";
import {
  activeRepeaterTab,
  dismissTabWarning,
  newTab,
  repeaterPendingIds,
  sendActive,
  updateRaw,
} from "../../state/repeater-store";
import { mac } from "../intercept/intercept-keys";
import { PasteCurlModal } from "./PasteCurlModal";
import { RepeaterControls } from "./RepeaterControls";
import { RepeaterEditor } from "./RepeaterEditor";
import { RepeaterResponse } from "./RepeaterResponse";
import { RepeaterSubTabs } from "./RepeaterSubTabs";

type NarrowView = "both" | "request" | "response";

const MODAL_BLOCKERS = ".modal-backdrop, .convert-result, .convert-menu";

function isPrimaryEnter(e: KeyboardEvent): boolean {
  if (e.key !== "Enter" || e.shiftKey || e.altKey || e.isComposing || e.repeat) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

export function RepeaterTab({ narrow = false }: { narrow?: boolean }) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [narrowView, setNarrowView] = useState<NarrowView>("both");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!isPrimaryEnter(e)) return;
      if (document.querySelector(MODAL_BLOCKERS) !== null) return;
      const target = e.target instanceof Element ? e.target : document.body;
      if (target.closest(".cm-panels, .cm-search") !== null) return;
      const inRaw = target.closest(".raw-editor") !== null;
      if (target.matches("input, textarea, select") && !inRaw) return;
      e.preventDefault();
      sendActive();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const tab = activeRepeaterTab();
  const sending = tab !== undefined && repeaterPendingIds.value.has(tab.id);
  const result = tab && tab.cursor >= 0 ? tab.history[tab.cursor]?.result : undefined;
  const hideRequest = narrow && narrowView === "response";
  const hideResponse = narrow && narrowView === "request";

  return (
    <div class="repeater" data-testid="repeater">
      <RepeaterSubTabs />
      {tab ? (
        <>
          <RepeaterControls
            tab={tab}
            sending={sending}
            onOpenPasteCurl={() => setPasteOpen(true)}
          />
          {tab.warning && (
            <ul
              class="rep-warnings"
              data-testid="repeater-tab-warnings"
              aria-label="Request warnings"
            >
              <li>
                {tab.warning}{" "}
                <button
                  type="button"
                  data-testid="repeater-dismiss-warning"
                  onClick={() => dismissTabWarning(tab.id)}
                >
                  Dismiss
                </button>
              </li>
            </ul>
          )}
          {narrow && (
            <div
              class="rep-narrow-bar"
              data-testid="repeater-narrow-toggle"
              role="group"
              aria-label="Pane view"
            >
              {(["both", "request", "response"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  class={narrowView === mode ? "toggle on" : "toggle"}
                  aria-pressed={narrowView === mode}
                  data-testid={`repeater-view-${mode}`}
                  onClick={() => setNarrowView(mode)}
                >
                  {mode === "both" ? "Stacked" : mode === "request" ? "Request" : "Response"}
                </button>
              ))}
            </div>
          )}
          <div class={narrow ? `rep-panes narrow view-${narrowView}` : "rep-panes"}>
            <section
              class="pane rep-request-pane"
              data-testid="repeater-request"
              hidden={hideRequest}
              style={hideRequest ? { display: "none" } : undefined}
            >
              <div class="pane-bar">
                <strong>Request</strong>
              </div>
              <RepeaterEditor
                key={tab.id}
                value={tab.raw}
                onChange={(text) => updateRaw(tab.id, text)}
              />
            </section>
            <RepeaterResponse result={result} sending={sending} hidden={hideResponse} />
          </div>
        </>
      ) : (
        <div class="rep-empty" data-testid="repeater-empty">
          <p>No Repeater tabs yet. Send a request from History or Intercept, or start one below.</p>
          <div class="rep-empty-actions">
            <button type="button" class="primary" onClick={() => newTab()}>
              + New Tab
            </button>
            <button
              type="button"
              data-testid="repeater-paste-curl"
              onClick={() => setPasteOpen(true)}
            >
              Paste cURL
            </button>
          </div>
        </div>
      )}
      {pasteOpen && <PasteCurlModal onClose={() => setPasteOpen(false)} />}
    </div>
  );
}
