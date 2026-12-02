import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { MessageView } from "../format/message-view";
import { bodyKindOf } from "../format/raw-lang";
import { MessageViewer } from "./MessageViewer";

type Mode = "raw" | "pretty" | "hex";
const MODES: Mode[] = ["raw", "pretty", "hex"];

type Props = { title: string; testId: string; view: MessageView; actions?: ComponentChildren };

export function MessagePane({ title, testId, view, actions }: Props) {
  const [mode, setMode] = useState<Mode>(view.binary ? "hex" : "pretty");
  const doc = view.doc(mode);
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
            onClick={() => setMode(m)}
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
      <MessageViewer text={doc} kind={mode === "hex" ? "plain" : bodyKindOf(view.language)} />
    </section>
  );
}
