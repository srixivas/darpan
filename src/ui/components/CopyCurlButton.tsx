import { useState } from "preact/hooks";
import { toCurl } from "../../shared/curl";
import type { HttpRequest } from "../../shared/http";
import { copyText } from "./clipboard";
import { CurlModal } from "./CurlModal";

export type RequestSource =
  { ok: true; request: HttpRequest; note?: string } | { ok: false; error: string };

type Props = { source: () => RequestSource; disabled?: boolean };

/** Copy as curl with an "include cookies" toggle; a read-only modal when the clipboard refuses. */
export function CopyCurlButton({ source, disabled }: Props) {
  const [cookies, setCookies] = useState(true);
  const [status, setStatus] = useState("");
  const [fallback, setFallback] = useState<string | null>(null);

  async function copy(): Promise<void> {
    const src = source();
    if (!src.ok) {
      setStatus(`Cannot copy: ${src.error}`);
      return;
    }
    const text = toCurl(src.request, { includeCookies: cookies });
    if (await copyText(text)) setStatus(src.note ? `Copied; ${src.note}` : "Copied");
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
          data-testid="curl-cookies"
          checked={cookies}
          onChange={(e) => setCookies(e.currentTarget.checked)}
        />
        include cookies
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
