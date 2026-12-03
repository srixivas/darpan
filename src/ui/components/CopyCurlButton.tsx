import { useState } from "preact/hooks";
import { toCurl } from "../../shared/curl";
import type { HttpRequest } from "../../shared/http";
import { credentialRules } from "../state/credential-rules";
import { copyText } from "./clipboard";
import { CurlModal } from "./CurlModal";

export type RequestSource =
  { ok: true; request: HttpRequest; note?: string } | { ok: false; error: string };

type Props = { source: () => RequestSource; disabled?: boolean };

/**
 * Copy as curl. Secrets are redacted unless "include secrets" is ticked; that choice lasts for one
 * copy and is never stored. A read-only modal opens when the clipboard refuses.
 */
export function CopyCurlButton({ source, disabled }: Props) {
  const [secrets, setSecrets] = useState(false);
  const [status, setStatus] = useState("");
  const [fallback, setFallback] = useState<string | null>(null);

  async function copy(): Promise<void> {
    const src = source();
    if (!src.ok) {
      setStatus(`Cannot copy: ${src.error}`);
      return;
    }
    const text = toCurl(src.request, { includeSecrets: secrets, rules: credentialRules.value });
    const label = secrets ? "Copied with secrets" : "Copied";
    setSecrets(false);
    if (await copyText(text)) setStatus(src.note ? `${label}; ${src.note}` : label);
    else {
      setStatus(src.note ?? "");
      setFallback(text);
    }
  }

  return (
    <span class="copy-curl">
      <button type="button" data-testid="copy-curl-button" disabled={disabled} onClick={copy}>
        Copy as curl
      </button>
      <label>
        <input
          type="checkbox"
          data-testid="curl-secrets"
          checked={secrets}
          onChange={(e) => setSecrets(e.currentTarget.checked)}
        />
        include secrets
      </label>
      {status && (
        <span class="copy-status" data-testid="copy-curl-status" role="status">
          {status}
        </span>
      )}
      {fallback !== null && <CurlModal text={fallback} onClose={() => setFallback(null)} />}
    </span>
  );
}
