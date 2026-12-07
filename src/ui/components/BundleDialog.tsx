import { useEffect, useRef, useState } from "preact/hooks";
import { BUNDLE_ENTRY_CAP, encodeBundle, renderMarkdown } from "../../shared/bundle";
import { credentialRules } from "../state/credential-rules";
import { fetchEntry } from "../state/bg-client";
import {
  bundleFileName,
  downloadText,
  loadBundleInputs,
  scopeIds,
  type BundleFormatChoice,
  type BundleScope,
} from "../state/bundle-export";
import { visibleIds } from "../state/history-filter";

type Props = { selectedId: number; onClose: () => void };

/**
 * Exports a redacted bundle for a local AI agent. There is no raw option: the file is built by the
 * shared fail-closed redaction and only read from History, so nothing here can touch a paused request.
 */
export function BundleDialog({ selectedId, onClose }: Props) {
  const [scope, setScope] = useState<BundleScope>("selected");
  const [format, setFormat] = useState<BundleFormatChoice>("json");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const visible = visibleIds.value;
  const { cutBy } = scopeIds("filter", null, visible);

  const abort = useRef(new AbortController());
  // Closing the dialog stops the sequential read.
  useEffect(() => () => abort.current.abort(), []);

  async function save(): Promise<void> {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const { ids } = scopeIds(scope, selectedId, visible);
      const { inputs, missing, aborted } = await loadBundleInputs(ids, fetchEntry, {
        onProgress: (done, total) => setStatus(`Loading ${done}/${total}`),
        signal: abort.current.signal,
      });
      if (aborted) return;
      const result = encodeBundle(inputs, { rules: credentialRules.value });
      if (!result.ok) {
        setStatus("");
        setError(result.error);
        return;
      }
      const at = new Date(result.bundle.exportedAt);
      const text = format === "json" ? result.json : renderMarkdown(result.bundle);
      const mime = format === "json" ? "application/json" : "text/markdown";
      downloadText(bundleFileName(at, format), text, mime);
      const s = result.bundle.summary;
      const notes = [
        s.bodiesOmitted > 0 ? `${s.bodiesOmitted} body(ies) omitted` : "",
        s.bodiesNotLoaded > 0 ? `${s.bodiesNotLoaded} body(ies) not loaded in History` : "",
        missing > 0 ? `${missing} entry(ies) no longer available` : "",
        s.excludedIncognitoOrUnknown > 0
          ? `${s.excludedIncognitoOrUnknown} capture(s) excluded: incognito or unknown`
          : "",
      ].filter(Boolean);
      setStatus(`Saved ${s.entries} exchange(s)${notes.length ? `; ${notes.join("; ")}` : ""}`);
    } catch (e) {
      setStatus("");
      setError(`Export failed: ${e instanceof Error ? e.message : "unexpected error"}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label="Export bundle">
      <div class="modal llm-modal" data-testid="bundle-dialog">
        <p class="llm-note">
          Secrets are always replaced by placeholders and cannot be included. Review the file before
          you share it.
        </p>
        <fieldset class="bundle-field">
          <legend>What to export</legend>
          <label>
            <input
              type="radio"
              name="bundle-scope"
              data-testid="bundle-scope-selected"
              checked={scope === "selected"}
              onChange={() => setScope("selected")}
            />
            The selected request
          </label>
          <label>
            <input
              type="radio"
              name="bundle-scope"
              data-testid="bundle-scope-filter"
              checked={scope === "filter"}
              onChange={() => setScope("filter")}
            />
            Everything the current filter shows ({visible.length}, at most {BUNDLE_ENTRY_CAP})
          </label>
        </fieldset>
        {scope === "filter" && cutBy > 0 && (
          <p class="llm-warning" data-testid="bundle-cut">
            {cutBy} newer request(s) will be left out. Narrow the filter to include them.
          </p>
        )}
        <fieldset class="bundle-field">
          <legend>Format</legend>
          <label>
            <input
              type="radio"
              name="bundle-format"
              data-testid="bundle-format-json"
              checked={format === "json"}
              onChange={() => setFormat("json")}
            />
            JSON (for tools)
          </label>
          <label>
            <input
              type="radio"
              name="bundle-format"
              data-testid="bundle-format-markdown"
              checked={format === "markdown"}
              onChange={() => setFormat("markdown")}
            />
            Markdown (for reading)
          </label>
        </fieldset>
        {error && (
          <p class="llm-warning" data-testid="bundle-error" role="alert">
            {error}
          </p>
        )}
        {status && (
          <span class="copy-status" data-testid="bundle-status" role="status">
            {status}
          </span>
        )}
        <div class="modal-actions llm-actions">
          <button
            type="button"
            data-testid="bundle-save"
            disabled={busy}
            onClick={() => void save()}
          >
            {busy ? "Preparing..." : "Download"}
          </button>
          <button type="button" data-testid="bundle-close" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
