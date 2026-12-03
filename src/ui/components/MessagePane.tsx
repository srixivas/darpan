import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { ParamMessageKind } from "../../shared/params";
import type { MessageView } from "../format/message-view";
import { bodyKindOf } from "../format/raw-lang";
import { CredentialsPanel } from "./CredentialsPanel";
import type { HighlightSpan } from "./highlight-span";
import { MessageViewer } from "./MessageViewer";
import { ParamsPanel } from "./ParamsPanel";

type Mode = "raw" | "pretty" | "hex" | "params" | "credentials";
const MODES: Mode[] = ["raw", "pretty", "hex", "params", "credentials"];

type Props = {
  title: string;
  kind: ParamMessageKind;
  testId: string;
  view: MessageView;
  actions?: ComponentChildren;
  onFindInHistory?: (value: string) => void;
};

export function MessagePane({ title, kind, testId, view, actions, onFindInHistory }: Props) {
  const [mode, setMode] = useState<Mode>(view.binary ? "hex" : "pretty");
  const [highlightSpan, setHighlightSpan] = useState<HighlightSpan | null>(null);
  return (
    <section class="pane" data-testid={testId}>
      <div class="pane-bar">
        <strong>{title}</strong>
        {MODES.map((m) => (
          <button
            key={m}
            type="button"
            class={m === mode ? "toggle on" : "toggle"}
            aria-pressed={m === mode}
            data-testid={`view-${m}`}
            onClick={() => {
              setHighlightSpan(null);
              setMode(m);
            }}
          >
            {m}
          </button>
        ))}
        {view.marker && (
          <span class="marker" data-testid="body-marker">
            {view.marker}
          </span>
        )}
        {actions && <span class="pane-actions">{actions}</span>}
      </div>
      {mode === "params" ? (
        <ParamsPanel
          raw={view.doc("raw")}
          kind={kind}
          editable={false}
          onSelectSpan={(span) => {
            setHighlightSpan((prev) => ({ ...span, seq: (prev?.seq ?? 0) + 1 }));
            setMode("raw");
          }}
        />
      ) : mode === "credentials" ? (
        <CredentialsPanel
          raw={view.doc("raw")}
          direction={kind}
          onFindInHistory={onFindInHistory}
          onSelectSpan={(span) => {
            setHighlightSpan((prev) => ({ ...span, seq: (prev?.seq ?? 0) + 1 }));
            setMode("raw");
          }}
        />
      ) : (
        <MessageViewer
          text={view.doc(mode)}
          kind={mode === "hex" ? "plain" : bodyKindOf(view.language)}
          highlightSpan={mode === "raw" ? highlightSpan : null}
          credentialDirection={mode === "raw" ? kind : undefined}
        />
      )}
    </section>
  );
}
