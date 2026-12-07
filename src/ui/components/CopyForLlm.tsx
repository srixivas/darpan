import { useState } from "preact/hooks";
import {
  COPY_LLM_ACTION_ID,
  type HistoryDetailActionCtx,
  type InterceptItemActionCtx,
  type RepeaterActionCtx,
} from "../actions";
import { ActionButton } from "./ActionButton";
import { LlmDialog } from "./LlmDialog";
import type { LlmSource } from "./llm-source";

type CopySurfaceCtx = HistoryDetailActionCtx | InterceptItemActionCtx | RepeaterActionCtx;

type Props =
  | {
      ctx: CopySurfaceCtx;
      disabled?: boolean;
      disabledReason?: string;
    }
  | {
      source: () => LlmSource;
      disabled?: boolean;
      disabledReason?: string;
    };

function fallbackCtxFromSource(source: () => LlmSource): HistoryDetailActionCtx {
  return {
    surface: "history-detail",
    entry: {
      id: 0,
      requestId: "",
      contextType: "page",
      resourceType: "Other",
      startedAt: 0,
      state: "complete",
      flags: {
        preflight: false,
        fromCache: false,
        redirected: false,
        requestBodyIncomplete: false,
      },
      request: { method: "GET", url: "https://example.com/", httpVersion: "HTTP/1.1", headers: [] },
    },
    entries: [],
    fetchEntry: async () => null,
    selectHistoryEntry: () => undefined,
    openTab: () => undefined,
    llmSource: source,
  };
}

/** One button for every entry point: History detail, Intercept item and Repeater. */
export function CopyForLlm(props: Props) {
  const [open, setOpen] = useState<Extract<LlmSource, { ok: true }> | null>(null);
  const [error, setError] = useState("");

  const baseCtx: CopySurfaceCtx = "ctx" in props ? props.ctx : fallbackCtxFromSource(props.source);
  const actionCtx: CopySurfaceCtx = {
    ...baseCtx,
    onOpenLlmDialog: (src) => {
      setError("");
      setOpen(src);
    },
    onCopyLlmError: (msg) => setError(msg),
  };

  return (
    <span class="copy-curl">
      <ActionButton
        actionId={COPY_LLM_ACTION_ID}
        ctx={actionCtx}
        {...(props.disabled !== undefined ? { disabled: props.disabled } : {})}
        {...(props.disabledReason !== undefined ? { disabledReason: props.disabledReason } : {})}
      />
      {error && (
        <span class="copy-status" data-testid="copy-llm-error" role="status">
          {error}
        </span>
      )}
      {open && <LlmDialog source={open} onClose={() => setOpen(null)} />}
    </span>
  );
}
