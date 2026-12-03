import { useEffect, useMemo, useState } from "preact/hooks";
import type { RepeaterResultDto } from "../../../shared/dto";
import { CredentialsPanel } from "../../components/CredentialsPanel";
import type { HighlightSpan } from "../../components/highlight-span";
import { MessageViewer } from "../../components/MessageViewer";
import { ParamsPanel } from "../../components/ParamsPanel";
import { Pill } from "../../components/Pill";
import { buildMessageView, type BodyMode, type MessageView } from "../../format/message-view";
import { bodyKindOf } from "../../format/raw-lang";
import { findCredentialInHistory } from "../../state/history-filter";
import { formatBytes, formatDuration } from "../history/columns";

type ResponseMode = BodyMode | "params" | "credentials";
const MODES: ResponseMode[] = ["raw", "pretty", "hex", "params", "credentials"];

type Props = {
  result: RepeaterResultDto | undefined;
  sending: boolean;
  hidden?: boolean;
};

export function RepeaterResponse({ result, sending, hidden = false }: Props) {
  const view = useMemo(
    () =>
      result && result.error === undefined
        ? buildMessageView({ kind: "response", message: result })
        : null,
    [result],
  );
  const defaultMode: ResponseMode = view?.binary ? "hex" : "pretty";
  const [modeState, setModeState] = useState<{ view: MessageView | null; mode: ResponseMode }>({
    view,
    mode: defaultMode,
  });
  const [highlightState, setHighlightState] = useState<{
    view: MessageView | null;
    span: HighlightSpan | null;
  }>({ view: null, span: null });
  useEffect(() => {
    setHighlightState({ view: null, span: null });
  }, [view]);
  const mode = modeState.view === view ? modeState.mode : defaultMode;

  return (
    <section
      class="pane rep-response-pane"
      data-testid="repeater-response"
      hidden={hidden}
      style={hidden ? { display: "none" } : undefined}
    >
      <div class="pane-bar rep-response-bar">
        <strong>Response</strong>
        {result && (
          <>
            {result.error !== undefined ? (
              <Pill kind="status" value={{ state: "failed" }} text="error" />
            ) : (
              <Pill
                kind="status"
                value={{ state: "complete", status: result.status }}
                text={result.status}
              />
            )}
            {result.error === undefined && result.statusText && (
              <span class="rep-status-text">{result.statusText}</span>
            )}
            {result.error === undefined && (
              <span class="rep-meta" data-testid="repeater-response-size">
                {formatBytes(result.size)}
              </span>
            )}
            <span class="rep-meta" data-testid="repeater-response-time">
              {formatDuration(result.timings.ms)}
            </span>
          </>
        )}
        {sending && (
          <span class="rep-sending" data-testid="repeater-sending-badge" role="status">
            Sending…
          </span>
        )}
        {view && (
          <span class="rep-modes">
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                class={m === mode ? "toggle on" : "toggle"}
                aria-pressed={m === mode}
                data-testid={`view-${m}`}
                onClick={() => {
                  setHighlightState({ view, span: null });
                  setModeState({ view, mode: m });
                }}
              >
                {m}
              </button>
            ))}
          </span>
        )}
        {view?.marker && (
          <span class="marker" data-testid="body-marker">
            {view.marker}
          </span>
        )}
      </div>

      {result && result.warnings.length > 0 && (
        <ul class="rep-warnings" data-testid="repeater-warnings" aria-label="Warnings">
          {result.warnings.map((w, i) => (
            <li key={`${i}-${w}`}>{w}</li>
          ))}
        </ul>
      )}

      {sending && !result ? (
        <div class="detail-empty rep-loading" data-testid="repeater-loading" role="status">
          <span
            class="rep-pending-medallion"
            data-testid="repeater-pending-medallion"
            aria-hidden="true"
          />
          Sending request…
        </div>
      ) : !result ? (
        <div class="detail-empty" data-testid="repeater-response-empty">
          Send a request to see the response.
        </div>
      ) : result.error !== undefined ? (
        <div class="rep-error-box" role="alert" data-testid="repeater-error">
          {result.error}
        </div>
      ) : (
        view &&
        (mode === "params" ? (
          <ParamsPanel
            raw={view.doc("raw")}
            kind="response"
            editable={false}
            onSelectSpan={(span) => {
              setHighlightState((prev) => ({
                view,
                span: { ...span, seq: (prev.span?.seq ?? 0) + 1 },
              }));
              setModeState({ view, mode: "raw" });
            }}
          />
        ) : mode === "credentials" ? (
          <CredentialsPanel
            raw={view.doc("raw")}
            direction="response"
            onFindInHistory={findCredentialInHistory}
            onSelectSpan={(span) => {
              setHighlightState((prev) => ({
                view,
                span: { ...span, seq: (prev.span?.seq ?? 0) + 1 },
              }));
              setModeState({ view, mode: "raw" });
            }}
          />
        ) : (
          <MessageViewer
            text={view.doc(mode)}
            kind={mode === "hex" ? "plain" : bodyKindOf(view.language)}
            highlightSpan={
              mode === "raw" && highlightState.view === view ? highlightState.span : null
            }
            credentialDirection={mode === "raw" ? "response" : undefined}
            testId="repeater-response-viewer"
          />
        ))
      )}
    </section>
  );
}
