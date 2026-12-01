import { useEffect, useState } from "preact/hooks";
import type { MessageView } from "../format/message-view";
import { MessageViewer } from "./MessageViewer";

type Mode = "raw" | "pretty" | "hex";
const MODES: Mode[] = ["raw", "pretty", "hex"];

type Props = { title: string; testId: string; view: MessageView };

export function MessagePane({ title, testId, view }: Props) {
  const [mode, setMode] = useState<Mode>(view.binary ? "hex" : "pretty");
  // A different message may be binary or not; reset the default when it changes.
  useEffect(() => setMode(view.binary ? "hex" : "pretty"), [view.binary, view.head]);

  const body = mode === "hex" ? view.hex : mode === "pretty" ? view.pretty || view.raw : view.raw;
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
      </div>
      <pre class="pane-head">{view.head}</pre>
      <MessageViewer text={body} language={mode === "hex" ? "none" : view.language} />
    </section>
  );
}
