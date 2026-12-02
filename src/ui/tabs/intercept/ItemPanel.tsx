import { Pill } from "../../components/Pill";
import type { PausedItemDto } from "../../../shared/dto";
import { CopyCurlButton, type RequestSource } from "../../components/CopyCurlButton";
import { drop, forward } from "../../state/intercept-actions";
import { drafts, wantResponse } from "../../state/intercept-state";
import {
  draftText,
  editedElsewhere,
  isEdited,
  setDraft,
  toggleId,
} from "../../state/intercept-store";
import { curlRequestFromRaw } from "./curl-source";
import { mac } from "./intercept-keys";
import { RawEditor } from "./RawEditor";
import { ariaShortcut, shortcutLabel, type ShortcutAction } from "./shortcut";

function curlSource(item: PausedItemDto): RequestSource {
  if (item.stage !== "request") return { ok: false, error: "only requests can be copied" };
  const scheme = item.url.startsWith("http://") ? "http" : "https";
  return curlRequestFromRaw(draftText(drafts.value, item), scheme);
}

function Kbd({ action }: { action: ShortcutAction }) {
  return <kbd>{shortcutLabel(action, mac)}</kbd>;
}

export function ItemPanel({ item }: { item: PausedItemDto }) {
  const edited = isEdited(drafts.value, item);
  const isRequest = item.stage === "request";

  return (
    <section class="item-panel" data-testid="intercept-detail">
      <div class="pane-bar">
        <span class={`stage ${item.stage}`}>{isRequest ? "REQ" : "RESP"}</span>
        <Pill kind="method" value={item.method} />
        {item.status !== undefined && (
          <Pill
            kind="status"
            value={{ state: "complete", status: item.status }}
            text={item.status}
          />
        )}
        <span class="q-url" title={item.url}>
          {item.url}
        </span>
        {edited && <span class="marker">edited</span>}
      </div>
      {editedElsewhere(drafts.value, item) && (
        <p class="note warn" data-testid="edited-elsewhere-note">
          ✎ Edited in another Darpan window. Forwarding here sends this version, not that edit.
        </p>
      )}
      {item.streaming && (
        <p class="note warn">Streaming response — forwarding will drop it unless edited.</p>
      )}
      {item.redirect && (
        <p class="note">
          Redirect: edits apply only if you change the status to a non-3xx code; otherwise it&apos;s
          forwarded unchanged. Edit the follow-up request to change what is sent next.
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
        onChange={(text) => (drafts.value = setDraft(drafts.value, item, text))}
      />
      <div class="item-actions">
        <button
          type="button"
          data-testid="forward-button"
          title={`Forward (${shortcutLabel("forward", mac)})`}
          aria-keyshortcuts={ariaShortcut("forward", mac)}
          onClick={() => forward(item)}
        >
          Forward <Kbd action="forward" />
        </button>
        {isRequest && (
          <label>
            <input
              type="checkbox"
              data-testid="intercept-response-checkbox"
              checked={wantResponse.value.has(item.id)}
              onChange={() => (wantResponse.value = toggleId(wantResponse.value, item.id))}
            />{" "}
            Intercept response to this request
          </label>
        )}
        {isRequest && (
          <button
            type="button"
            data-testid="forward-intercept-response-button"
            title={`Forward, then pause the response to edit it (${shortcutLabel("forwardIntercept", mac)})`}
            aria-keyshortcuts={ariaShortcut("forwardIntercept", mac)}
            onClick={() => forward(item, true)}
          >
            Forward + intercept response <Kbd action="forwardIntercept" />
          </button>
        )}
        <button
          type="button"
          data-testid="drop-button"
          title={`Drop (${shortcutLabel("drop", mac)})`}
          aria-keyshortcuts={ariaShortcut("drop", mac)}
          onClick={() => drop(item)}
        >
          Drop <Kbd action="drop" />
        </button>
        <CopyCurlButton source={() => curlSource(item)} disabled={!isRequest} />
        <button type="button" disabled title="coming in P5">
          Send to Repeater
        </button>
      </div>
    </section>
  );
}
