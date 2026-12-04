import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CHAT_TARGETS, openChat } from "../../shared/llm";
import { credentialRules } from "../state/credential-rules";
import { copyText } from "./clipboard";
import { freshDraft, previewPrompt, type LlmDraft } from "./llm-dialog-state";
import type { LlmSource } from "./llm-source";

type Props = { source: Extract<LlmSource, { ok: true }>; onClose: () => void };

/**
 * Previews the exact prompt and copies that same string. Include secrets is per copy and lives in
 * this component's state only; closing the dialog forgets it.
 */
export function LlmDialog({ source, onClose }: Props) {
  const [draft, setDraft] = useState<LlmDraft>(freshDraft);
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const built = useMemo(
    () => previewPrompt(source, draft, credentialRules.value),
    [source, draft, credentialRules.value],
  );

  useEffect(() => {
    if (manual) {
      area.current?.focus();
      area.current?.select();
    }
  }, [manual]);

  async function copy(): Promise<void> {
    if (await copyText(built.text)) {
      setManual(false);
      setStatus(built.secretsIncluded ? "Copied with secrets" : "Copied");
    } else {
      setStatus("");
      setManual(true);
    }
  }

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label="Copy for LLM">
      <div class="modal llm-modal" data-testid="llm-dialog">
        {source.note && <p class="llm-note">{source.note}</p>}
        <label class="llm-field">
          Your question
          <textarea
            data-testid="llm-question"
            rows={2}
            value={draft.question}
            onInput={(e) => setDraft({ ...draft, question: e.currentTarget.value })}
          />
        </label>
        <label class="llm-secrets">
          <input
            type="checkbox"
            data-testid="llm-secrets"
            checked={draft.includeSecrets}
            onChange={(e) => setDraft({ ...draft, includeSecrets: e.currentTarget.checked })}
          />
          Include secrets
        </label>
        {draft.includeSecrets ? (
          <p class="llm-warning" data-testid="llm-secrets-warning" role="alert">
            Cookies, tokens and credentials are in the text below and will be sent to the LLM you
            paste it into.
          </p>
        ) : (
          <p class="llm-note">
            Secrets are replaced by placeholders; the same value always gets the same one.
          </p>
        )}
        {built.truncated.length > 0 && (
          <p class="llm-warning" data-testid="llm-truncated">
            Truncated: {built.truncated.join("; ")}.
          </p>
        )}
        <textarea
          ref={area}
          readOnly
          rows={14}
          value={built.text}
          data-testid="llm-preview"
          aria-label="Prompt preview"
        />
        {manual && (
          <p class="llm-warning" data-testid="llm-fallback" role="alert">
            The clipboard is unavailable. The text above is selected; copy it manually.
          </p>
        )}
        {status && (
          <span class="copy-status" data-testid="llm-status" role="status">
            {status}
          </span>
        )}
        <div class="modal-actions llm-actions">
          {CHAT_TARGETS.map((t) => (
            <button
              type="button"
              key={t.id}
              data-testid={`llm-open-${t.id}`}
              title={`Open a blank ${t.label} chat, then paste`}
              onClick={() => openChat(t.id, (props) => chrome.tabs.create(props))}
            >
              Open {t.label}
            </button>
          ))}
          <button type="button" data-testid="llm-copy" onClick={copy}>
            Copy
          </button>
          <button type="button" data-testid="llm-close" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
