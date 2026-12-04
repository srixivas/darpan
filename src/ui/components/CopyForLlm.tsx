import { useState } from "preact/hooks";
import { LlmDialog } from "./LlmDialog";
import type { LlmSource } from "./llm-source";

type Props = { source: () => LlmSource; disabled?: boolean };

/** One button for every entry point: History detail, Intercept item and Repeater. */
export function CopyForLlm({ source, disabled }: Props) {
  const [open, setOpen] = useState<Extract<LlmSource, { ok: true }> | null>(null);
  const [error, setError] = useState("");

  function show(): void {
    const src = source();
    if (src.ok) {
      setError("");
      setOpen(src);
    } else setError(`Cannot copy: ${src.error}`);
  }

  return (
    <span class="copy-curl">
      <button type="button" data-testid="copy-llm-button" disabled={disabled} onClick={show}>
        Copy for LLM
      </button>
      {error && (
        <span class="copy-status" data-testid="copy-llm-error" role="status">
          {error}
        </span>
      )}
      {open && <LlmDialog source={open} onClose={() => setOpen(null)} />}
    </span>
  );
}
