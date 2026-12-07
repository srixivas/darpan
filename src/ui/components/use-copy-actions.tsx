import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { CopyActionCallbacks, CopyCurlOutcome } from "../actions";
import { bundleDialogFor } from "../state/bundle-export";
import { CurlModal } from "./CurlModal";
import { LlmDialog } from "./LlmDialog";
import type { LlmSource } from "./llm-source";

export type CopyActionBundle = {
  readonly callbacks: CopyActionCallbacks;
  readonly controls: ComponentChildren;
  readonly modals: ComponentChildren;
};

/**
 * Shared state for Copy as curl (one-shot "include secrets", transient status, clipboard fallback
 * modal) and Copy for LLM (dialog + error status) so both actions render natively inside ActionBar.
 */
export function useCopyActions(resetKey: string | number): CopyActionBundle {
  const [secrets, setSecrets] = useState(false);
  const [curlStatus, setCurlStatus] = useState("");
  const [curlFallback, setCurlFallback] = useState<string | null>(null);
  const [llmSource, setLlmSource] = useState<Extract<LlmSource, { ok: true }> | null>(null);
  const [llmError, setLlmError] = useState("");

  useEffect(() => {
    setSecrets(false);
    setCurlStatus("");
    setCurlFallback(null);
    setLlmSource(null);
    setLlmError("");
  }, [resetKey]);

  const callbacks: CopyActionCallbacks = {
    includeSecrets: secrets,
    onCopyCurlResult: (outcome: CopyCurlOutcome) => {
      setSecrets(false);
      if (outcome.kind === "error") {
        setCurlStatus(outcome.message);
      } else if (outcome.kind === "copied") {
        setCurlStatus(outcome.status);
      } else {
        setCurlStatus(outcome.status);
        setCurlFallback(outcome.text);
      }
    },
    onOpenLlmDialog: (src) => {
      setLlmError("");
      setLlmSource(src);
    },
    onCopyLlmError: (msg) => setLlmError(msg),
    // Shared signal, rendered once by History: reading other entries re-renders the detail pane.
    onOpenBundleDialog: (id) => {
      bundleDialogFor.value = id;
    },
  };

  const controls = (
    <span class="action-inline-control copy-curl-meta">
      <label class="action-checkbox">
        <input
          type="checkbox"
          data-testid="curl-secrets"
          checked={secrets}
          onChange={(e) => setSecrets(e.currentTarget.checked)}
        />
        <span>include secrets</span>
      </label>
      {curlStatus && (
        <span class="copy-status" data-testid="copy-curl-status" role="status" aria-live="polite">
          {curlStatus}
        </span>
      )}
      {llmError && (
        <span class="copy-status" data-testid="copy-llm-error" role="status" aria-live="polite">
          {llmError}
        </span>
      )}
    </span>
  );

  const modals = (
    <>
      {curlFallback !== null && (
        <CurlModal text={curlFallback} onClose={() => setCurlFallback(null)} />
      )}
      {llmSource !== null && <LlmDialog source={llmSource} onClose={() => setLlmSource(null)} />}
    </>
  );

  return { callbacks, controls, modals };
}
