import { useEffect, useState } from "preact/hooks";
import { Pill } from "../../components/Pill";
import type { PausedItemDto } from "../../../shared/dto";
import { CopyCurlButton, type RequestSource } from "../../components/CopyCurlButton";
import { CopyForLlm } from "../../components/CopyForLlm";
import { CredentialsPanel } from "../../components/CredentialsPanel";
import type { LlmSource } from "../../components/llm-source";
import type { HighlightSpan } from "../../components/highlight-span";
import { InitiatorLine } from "../../components/InitiatorLine";
import { ParamsPanel } from "../../components/ParamsPanel";
import { COMPRESSED_NOT_LOADED } from "../../../shared/lazy-body";
import { send } from "../../state/bg-client";
import { drop, forward } from "../../state/intercept-actions";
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
import { repeaterNameForRequest, sendToRepeater } from "../../state/repeater-store";
import { curlRequestFromRaw } from "./curl-source";
import { mac } from "./intercept-keys";
import { llmSourceFromRaw } from "./llm-source";
import { RawEditor } from "./RawEditor";
import { ariaShortcut, shortcutLabel, type ShortcutAction } from "./shortcut";

function curlSource(item: PausedItemDto, original: string | undefined): RequestSource {
  if (item.stage !== "request") return { ok: false, error: "only requests can be copied" };
  if (original === undefined) return { ok: false, error: "still loading" };
  const scheme = item.url.startsWith("http://") ? "http" : "https";
  return curlRequestFromRaw(draftText(drafts.value, item, original), scheme);
}

function llmSource(item: PausedItemDto, original: string | undefined): LlmSource {
  if (item.stage !== "request") return { ok: false, error: "only requests can be copied" };
  if (original === undefined) return { ok: false, error: "still loading" };
  const scheme = item.url.startsWith("http://") ? "http" : "https";
  return llmSourceFromRaw(draftText(drafts.value, item, original), scheme);
}

function Kbd({ action }: { action: ShortcutAction }) {
  return <kbd>{shortcutLabel(action, mac)}</kbd>;
}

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
            <button
              type="button"
              data-testid="load-body"
              onClick={() => send({ type: "intercept.loadBody", id: item.id })}
            >
              Load body
            </button>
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
          <button
            type="button"
            class="primary"
            data-testid="forward-button"
            title={`Forward (${shortcutLabel("forward", mac)})`}
            aria-keyshortcuts={ariaShortcut("forward", mac)}
            onClick={() => forward(item)}
          >
            Forward <Kbd action="forward" />
          </button>
          <button
            type="button"
            class="danger"
            data-testid="drop-button"
            title={`Drop (${shortcutLabel("drop", mac)})`}
            aria-keyshortcuts={ariaShortcut("drop", mac)}
            onClick={() => drop(item)}
          >
            Drop <Kbd action="drop" />
          </button>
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
          {isRequest && (
            <button
              type="button"
              data-testid="forward-intercept-response-button"
              disabled={responsesOff}
              title={
                responsesOff
                  ? "Response interception is Off; choose Marked only or All"
                  : `Forward, then pause the response to edit it (${shortcutLabel("forwardIntercept", mac)})`
              }
              aria-keyshortcuts={responsesOff ? undefined : ariaShortcut("forwardIntercept", mac)}
              onClick={() => forward(item, true)}
            >
              Forward + intercept response <Kbd action="forwardIntercept" />
            </button>
          )}
          <CopyCurlButton
            key={item.id}
            source={() => curlSource(item, original)}
            disabled={!isRequest}
          />
          <CopyForLlm
            key={`llm-${item.id}`}
            source={() => llmSource(item, original)}
            disabled={!isRequest}
          />
          <button
            type="button"
            class="secondary"
            data-testid="send-to-repeater"
            disabled={!isRequest || currentRaw === undefined}
            title={
              isRequest
                ? `Send to Repeater (${shortcutLabel("sendToRepeater", mac)})`
                : "Only requests can be sent to Repeater"
            }
            aria-keyshortcuts={isRequest ? ariaShortcut("sendToRepeater", mac) : undefined}
            onClick={() => {
              if (currentRaw === undefined) return;
              sendToRepeater(currentRaw, repeaterNameForRequest(item.method, item.url), {
                scheme: item.url.startsWith("http://") ? "http" : "https",
              });
            }}
          >
            Send to Repeater {isRequest && <Kbd action="sendToRepeater" />}
          </button>
        </div>
      </div>
    </section>
  );
}
