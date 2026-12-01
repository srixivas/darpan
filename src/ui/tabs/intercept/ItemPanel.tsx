import type { PausedItemDto } from "../../../shared/dto";
import { parseRawRequest } from "../../../shared/http";
import { CopyCurlButton, type RequestSource } from "../../components/CopyCurlButton";
import { drop, forward } from "../../state/intercept-actions";
import { drafts, lastResult } from "../../state/intercept-state";
import { draftText, isEdited, setDraft } from "../../state/intercept-store";
import { RawEditor } from "./RawEditor";

function curlSource(item: PausedItemDto): RequestSource {
  if (item.stage !== "request") return { ok: false, error: "only requests can be copied" };
  const parsed = parseRawRequest(draftText(drafts.value, item), {
    scheme: item.url.startsWith("http://") ? "http" : "https",
  });
  return parsed.ok ? { ok: true, request: parsed.value } : { ok: false, error: parsed.error };
}

export function ItemPanel({ item }: { item: PausedItemDto }) {
  const edited = isEdited(drafts.value, item);
  const result = lastResult.value;
  const messages = result ? [...result.warnings, ...(result.error ? [result.error] : [])] : [];
  const isRequest = item.stage === "request";

  return (
    <section class="item-panel" data-testid="intercept-detail">
      <div class="pane-bar">
        <span class={`stage ${item.stage}`}>{isRequest ? "REQ" : "RESP"}</span>
        <strong>
          {item.method} {item.status ?? ""}
        </strong>
        <span class="q-url" title={item.url}>
          {item.url}
        </span>
        {edited && <span class="marker">edited</span>}
      </div>
      {item.streaming && (
        <p class="note warn">Streaming response — forwarding will drop it unless edited.</p>
      )}
      {item.redirect && (
        <p class="note">
          Redirect: Chrome follows the original redirect, so this response is read-only. Forward it
          and edit the follow-up request instead.
        </p>
      )}
      {item.bodyUnavailable && <p class="note">Body not shown: {item.bodyUnavailable}</p>}
      {isRequest && (
        <p class="note">Host and Content-Length are set by Chrome and may be overridden on send.</p>
      )}
      {item.notes.map((n) => (
        <p class="note" key={n}>
          {n}
        </p>
      ))}
      {item.setCookies.length > 0 && (
        <details class="note" data-testid="set-cookies">
          <summary>Set-Cookie (read-only: Chrome already stored these)</summary>
          <pre>{item.setCookies.join("\n")}</pre>
        </details>
      )}
      <RawEditor
        key={item.id}
        initial={draftText(drafts.value, item)}
        original={item.raw}
        edited={edited}
        readOnly={item.redirect}
        onChange={(text) => (drafts.value = setDraft(drafts.value, item, text))}
      />
      <div class="item-actions">
        <button type="button" data-testid="forward-button" onClick={() => forward(item)}>
          Forward
        </button>
        {isRequest && (
          <button
            type="button"
            data-testid="forward-intercept-response-button"
            title="Ctrl/Cmd+Shift+Enter"
            onClick={() => forward(item, true)}
          >
            Forward + intercept response
          </button>
        )}
        <button type="button" data-testid="drop-button" onClick={() => drop(item)}>
          Drop
        </button>
        <CopyCurlButton source={() => curlSource(item)} disabled={!isRequest} />
        <button type="button" disabled title="coming in P5">
          Send to Repeater
        </button>
      </div>
      {messages.length > 0 && (
        <ul class="warnings" data-testid="intercept-warnings">
          {messages.map((m) => (
            <li key={m} class={result?.error ? "err" : ""}>
              {m}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
