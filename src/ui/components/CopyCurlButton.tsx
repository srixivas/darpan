import { useState } from "preact/hooks";
import type { HttpRequest } from "../../shared/http";
import {
  COPY_CURL_ACTION_ID,
  type CopyCurlOutcome,
  type HistoryDetailActionCtx,
  type InterceptItemActionCtx,
  type RepeaterActionCtx,
  type RequestCurlSource,
} from "../actions";
import { ActionButton } from "./ActionButton";
import { CurlModal } from "./CurlModal";

export type RequestSource =
  { ok: true; request: HttpRequest; note?: string } | { ok: false; error: string };

export type CopySurfaceCtx = HistoryDetailActionCtx | InterceptItemActionCtx | RepeaterActionCtx;

type Props =
  | {
      ctx: CopySurfaceCtx;
      disabled?: boolean;
      disabledReason?: string;
    }
  | {
      source: () => RequestSource;
      disabled?: boolean;
      disabledReason?: string;
    };

function fallbackCtxFromSource(source: () => RequestCurlSource): HistoryDetailActionCtx {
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
    curlSource: source,
  };
}

/**
 * Copy as curl. Secrets are redacted unless "include secrets" is ticked; that choice lasts for one
 * copy and is never stored. A read-only modal opens when the clipboard refuses.
 */
export function CopyCurlButton(props: Props) {
  const [secrets, setSecrets] = useState(false);
  const [status, setStatus] = useState("");
  const [fallback, setFallback] = useState<string | null>(null);

  const onCopyCurlResult = (outcome: CopyCurlOutcome): void => {
    setSecrets(false);
    if (outcome.kind === "error") {
      setStatus(outcome.message);
    } else if (outcome.kind === "copied") {
      setStatus(outcome.status);
    } else {
      setStatus(outcome.status);
      setFallback(outcome.text);
    }
  };

  const baseCtx: CopySurfaceCtx = "ctx" in props ? props.ctx : fallbackCtxFromSource(props.source);
  const actionCtx: CopySurfaceCtx = {
    ...baseCtx,
    includeSecrets: secrets,
    onCopyCurlResult,
  };

  return (
    <span class="copy-curl">
      <ActionButton
        actionId={COPY_CURL_ACTION_ID}
        ctx={actionCtx}
        {...(props.disabled !== undefined ? { disabled: props.disabled } : {})}
        {...(props.disabledReason !== undefined ? { disabledReason: props.disabledReason } : {})}
      />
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
