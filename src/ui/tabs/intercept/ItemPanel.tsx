import { useEffect, useState } from "preact/hooks";
import { COMPRESSED_NOT_LOADED } from "../../../shared/lazy-body";
import type { PausedItemDto } from "../../../shared/dto";
import {
  DROP_ACTION_ID,
  FORWARD_ACTION_ID,
  FORWARD_INTERCEPT_ACTION_ID,
  LOAD_BODY_ACTION_ID,
  SEND_TO_REPEATER_ACTION_ID,
  listActions,
  type InterceptItemActionCtx,
} from "../../actions";
import { ActionButton } from "../../components/ActionButton";
import { CopyCurlButton } from "../../components/CopyCurlButton";
import { CopyForLlm } from "../../components/CopyForLlm";
import { CredentialsPanel } from "../../components/CredentialsPanel";
import type { HighlightSpan } from "../../components/highlight-span";
import { InitiatorLine } from "../../components/InitiatorLine";
import { ParamsPanel } from "../../components/ParamsPanel";
import { Pill } from "../../components/Pill";
import { send } from "../../state/bg-client";
import {
  drafts,
  effectiveResponseMode,
  intercept,
  wantResponse,
} from "../../state/intercept-state";
import {
  draftText,
  editedElsewhere,
  isEdited,
  setDraft,
  toggleId,
} from "../../state/intercept-store";
import { rawFor, requestRaw } from "../../state/raw-cache";
import { RawEditor } from "./RawEditor";

export function ItemPanel({ item }: { item: PausedItemDto }) {
  const [viewMode, setViewMode] = useState<"raw" | "params" | "credentials">("raw");
  const [highlightSpan, setHighlightSpan] = useState<HighlightSpan | null>(null);
  const edited = isEdited(drafts.value, item);
  const isRequest = item.stage === "request";
  const responsesOff = effectiveResponseMode(intercept.value.state) === "off";
  const loaded = rawFor(item);
  const original = loaded?.raw;
  const currentRaw = original === undefined ? undefined : draftText(drafts.value, item, original);
  useEffect(() => requestRaw(item, send), [item.id, item.rev]);

  const itemCtx: InterceptItemActionCtx = {
    surface: "intercept-item",
    item,
    ...(currentRaw !== undefined ? { raw: currentRaw } : {}),
    canAct: true,
    interceptResponse: !responsesOff && wantResponse.value.has(item.id),
    responsesOff,
  };
  const pluginActions = listActions("intercept-item").filter((a) => !a.core);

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
        <span class="pane-actions">
          <button
            type="button"
            class={viewMode === "raw" ? "toggle on" : "toggle"}
            aria-pressed={viewMode === "raw"}
            data-testid="intercept-view-raw"
            onClick={() => {
              setHighlightSpan(null);
              setViewMode("raw");
            }}
          >
            Raw
          </button>
          <button
            type="button"
            class={viewMode === "params" ? "toggle on" : "toggle"}
            aria-pressed={viewMode === "params"}
            data-testid="intercept-view-params"
            onClick={() => {
              setHighlightSpan(null);
              setViewMode("params");
            }}
          >
            Params
          </button>
          <button
            type="button"
            class={viewMode === "credentials" ? "toggle on" : "toggle"}
            aria-pressed={viewMode === "credentials"}
            data-testid="view-credentials"
            onClick={() => {
              setHighlightSpan(null);
              setViewMode("credentials");
            }}
          >
            Credentials
          </button>
        </span>
      </div>
      <InitiatorLine key={item.id} initiator={item.initiator} />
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
      {(item.bodyUnavailable ?? loaded?.tooLarge) && (
        <p class="note">
          Body not shown: {item.bodyUnavailable ?? loaded?.tooLarge}{" "}
          {item.bodyUnavailable === COMPRESSED_NOT_LOADED && (
            <ActionButton actionId={LOAD_BODY_ACTION_ID} ctx={itemCtx} />
          )}
        </p>
      )}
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
      {original === undefined || currentRaw === undefined ? (
        <div class="raw-skeleton" data-testid="raw-loading" role="status" aria-busy="true">
          <span>Loading…</span>
        </div>
      ) : viewMode === "params" ? (
        <ParamsPanel
          key={item.id}
          raw={currentRaw}
          kind={isRequest ? "request" : "response"}
          editable={true}
          onChange={(nextRaw) => (drafts.value = setDraft(drafts.value, item, nextRaw, original))}
          onSelectSpan={(span) => {
            setHighlightSpan((prev) => ({ ...span, seq: (prev?.seq ?? 0) + 1 }));
            setViewMode("raw");
          }}
        />
      ) : viewMode === "credentials" ? (
        <CredentialsPanel
          key={item.id}
          raw={currentRaw}
          direction={isRequest ? "request" : "response"}
          onSelectSpan={(span) => {
            setHighlightSpan((prev) => ({ ...span, seq: (prev?.seq ?? 0) + 1 }));
            setViewMode("raw");
          }}
        />
      ) : (
        <RawEditor
          key={item.id}
          initial={currentRaw}
          original={original}
          edited={edited}
          highlightSpan={highlightSpan}
          credentialDirection={isRequest ? "request" : "response"}
          onChange={(text) => (drafts.value = setDraft(drafts.value, item, text, original))}
        />
      )}
      <div class="item-actions" data-testid="item-actions">
        <div class="item-actions-main">
          <ActionButton actionId={FORWARD_ACTION_ID} ctx={itemCtx} />
          <ActionButton actionId={DROP_ACTION_ID} ctx={itemCtx} />
        </div>
        <div class="item-actions-extra">
          {isRequest && (
            <label
              title={
                responsesOff ? "Response interception is Off; choose Marked only or All" : undefined
              }
            >
              <input
                type="checkbox"
                data-testid="intercept-response-checkbox"
                disabled={responsesOff}
                checked={!responsesOff && wantResponse.value.has(item.id)}
                onChange={() => (wantResponse.value = toggleId(wantResponse.value, item.id))}
              />{" "}
              Intercept response to this request
            </label>
          )}
          {isRequest && <ActionButton actionId={FORWARD_INTERCEPT_ACTION_ID} ctx={itemCtx} />}
          <CopyCurlButton key={item.id} ctx={itemCtx} />
          <CopyForLlm key={`llm-${item.id}`} ctx={itemCtx} />
          <ActionButton
            actionId={SEND_TO_REPEATER_ACTION_ID}
            ctx={itemCtx}
            showShortcutBadge={isRequest}
          />
          {pluginActions.map((a) => (
            <ActionButton key={a.id} actionId={a.id} ctx={itemCtx} />
          ))}
        </div>
      </div>
    </section>
  );
}
