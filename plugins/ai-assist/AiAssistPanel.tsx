import { useEffect, useRef, useState } from "preact/hooks";
import type { UiPluginTabContext } from "../../src/extensions/ui";
import { credentialRules } from "../../src/ui/state/credential-rules";
import { visibleIds } from "../../src/ui/state/history-filter";
import type { Assist } from "./assist";
import { PRESETS } from "./presets";
import { MAX_EXCHANGES } from "./prompt";
import { loadScope } from "./scope";
import { PROVIDER_GROUPS, PROVIDERS, isProviderId, providersInGroup } from "./src/gateway/registry";
import { assistState, ensureAssist, guard } from "./runtime";
import { testPanelShouldThrow } from "./test-hooks";
import "./ai-assist.css";

/** Rebuilding the prompt throws away manual edits, so ask first when there are any. */
function confirmDiscard(assist: Assist): boolean {
  return (
    !assist.edited.value || window.confirm("This discards your edits to the preview. Continue?")
  );
}

function Settings({ assist }: { assist: Assist }) {
  const s = assist.settings.value;
  const [warnDisk, setWarnDisk] = useState(false);
  const info = PROVIDERS[s.provider];
  return (
    <section data-testid="ai-settings">
      <h2>AI assist</h2>
      <p>
        {s.enabled
          ? "Darpan sends a redacted prompt to the one provider you choose, from this page, and only when you click Send. Nothing is sent during interception."
          : "Ask an AI about captured requests. Off by default: nothing is requested, sent or stored until you enable it."}
      </p>
      <label>
        Provider{" "}
        <select
          data-testid="ai-provider"
          value={s.provider}
          disabled={s.enabled}
          onChange={(e) => {
            const v = e.currentTarget.value;
            if (isProviderId(v)) assist.setProvider(v);
          }}
        >
          {PROVIDER_GROUPS.map((g) => {
            const ids = providersInGroup(g.id);
            return ids.length === 0 ? null : (
              <optgroup key={g.id} label={g.label}>
                {ids.map((id) => (
                  <option key={id} value={id}>
                    {PROVIDERS[id].label}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
      </label>{" "}
      <label>
        Model{" "}
        <input
          data-testid="ai-model"
          value={assist.currentModel.value}
          placeholder={info.defaultModel}
          spellcheck={false}
          onChange={(e) => assist.setModel(e.currentTarget.value.trim())}
        />
      </label>
      {info.userBase && (
        <p>
          <label>
            Server URL{" "}
            <input
              data-testid="ai-base-url"
              value={s.localBaseUrl}
              placeholder={info.base}
              spellcheck={false}
              disabled={s.enabled}
              list="ai-base-url-presets"
              onChange={(e) => assist.setLocalBaseUrl(e.currentTarget.value)}
            />
          </label>
          <datalist id="ai-base-url-presets">
            {info.userBase.presets.map((p) => (
              <option key={p.url} value={p.url}>
                {p.label}
              </option>
            ))}
          </datalist>
        </p>
      )}
      {info.group === "local" && (
        <p class="note" data-testid="ai-local-note">
          Local: requests stay on this machine. Redaction, preview and Send work the same as for any
          other provider.
        </p>
      )}
      {info.thirdParty && (
        <p class="note warn" data-testid="ai-third-party">
          {info.label} is a third party: it forwards your prompt to the model provider it selects.
        </p>
      )}
      <p>
        {s.enabled ? (
          <button type="button" data-testid="ai-disable" onClick={() => guard(assist.disable())}>
            Turn off and forget token
          </button>
        ) : (
          <button
            type="button"
            class="primary"
            data-testid="ai-enable"
            disabled={assist.pending.value}
            onClick={() => guard(assist.enable())}
          >
            Enable Ask AI ({info.label})
          </button>
        )}{" "}
        {assist.pending.value && <span>Waiting for the Chrome permission prompt…</span>}
      </p>
      {s.enabled && (
        <>
          <label>
            {info.tokenOptional ? "API key (optional)" : "API token"}{" "}
            <input
              type="password"
              autocomplete="off"
              spellcheck={false}
              data-testid="ai-token"
              value={assist.token.value}
              onChange={(e) => guard(assist.setToken(e.currentTarget.value))}
            />
          </label>
          <p>
            <label>
              <input
                type="checkbox"
                data-testid="ai-persist"
                checked={s.persistToken}
                onChange={(e) => {
                  if (e.currentTarget.checked) {
                    e.currentTarget.checked = false;
                    setWarnDisk(true);
                  } else {
                    guard(assist.setPersist(false, false));
                  }
                }}
              />{" "}
              Keep the token after the browser restarts
            </label>
          </p>
          {warnDisk && (
            <p class="note warn" data-testid="ai-persist-warning">
              The token will be saved unencrypted on disk in this browser profile.{" "}
              <button
                type="button"
                data-testid="ai-persist-confirm"
                onClick={() => {
                  setWarnDisk(false);
                  guard(assist.setPersist(true, true));
                }}
              >
                Save to disk
              </button>{" "}
              <button type="button" onClick={() => setWarnDisk(false)}>
                Cancel
              </button>
            </p>
          )}
        </>
      )}
      {assist.settingsError.value && (
        <p class="note warn" role="alert" data-testid="ai-settings-error">
          {assist.settingsError.value}
        </p>
      )}
    </section>
  );
}

function Scope({ assist, ctx }: { assist: Assist; ctx: UiPluginTabContext }) {
  const ids = assist.selection.value;
  const filtered = visibleIds.value.length;
  const scope = assist.scope.value;
  return (
    <section>
      <h2>Requests</h2>
      <fieldset class="radio-group" data-testid="ai-scope">
        <legend>Ask about</legend>
        <label>
          <input
            type="radio"
            name="ai-scope"
            data-testid="ai-scope-selected"
            checked={scope === "selected"}
            onChange={(e) => {
              if (confirmDiscard(assist)) assist.setScope("selected");
              else e.currentTarget.checked = false;
            }}
          />{" "}
          Selected requests ({ids.length})
        </label>
        <label>
          <input
            type="radio"
            name="ai-scope"
            data-testid="ai-scope-filter"
            checked={scope === "filter"}
            disabled={filtered === 0}
            onChange={(e) => {
              if (confirmDiscard(assist)) assist.setScope("filter");
              else e.currentTarget.checked = false;
            }}
          />{" "}
          Filtered results ({filtered}, at most {MAX_EXCHANGES})
        </label>
      </fieldset>
      {scope === "selected" &&
        (ids.length === 0 ? (
          <p>Use “Ask AI” on a History entry to add it here.</p>
        ) : (
          <ul class="ai-selection" data-testid="ai-selection">
            {ids.map((id) => {
              const e = ctx.entries.find((x) => x.id === id);
              return (
                <li key={id}>
                  <button
                    type="button"
                    aria-label="Remove from AI selection"
                    onClick={() => confirmDiscard(assist) && assist.removeFromSelection(id)}
                  >
                    ×
                  </button>{" "}
                  <span>{e ? `${e.method} ${e.url}` : `#${id} (no longer in history)`}</span>
                </li>
              );
            })}
          </ul>
        ))}
      {scope === "filter" && (
        <p>
          Everything the History filter shows, oldest first, up to {MAX_EXCHANGES} requests.
          Requests from incognito tabs, or tabs whose state is unknown, are left out.
        </p>
      )}
    </section>
  );
}

function ReviewNotice({ local }: { local: boolean }) {
  return (
    <p class="note warn" role="note" id="ai-review-notice" data-testid="ai-review-notice">
      Review before sending: redaction is best effort. Cookies, auth headers and tokens are masked,
      but other personal or sensitive data (names, emails, IDs, response bodies) may remain. Edit or
      exclude anything you don&apos;t want to share.
      {local && " This prompt stays on this machine."}
    </p>
  );
}

function Preview({ assist }: { assist: Assist }) {
  const p = assist.preview.value;
  const sc = assist.previewScope.value;
  const source = assist.source.value;
  const excluded = assist.excluded.value;
  const out = assist.outgoing.value;
  if (!p) return null;
  // Exclusions stay on screen even when everything is excluded, so they can be undone.
  const exclusions = source.length > 0 && (
    <ul class="ai-selection" data-testid="ai-exclusions">
      {source.map((e, i) => (
        <li key={i}>
          <label>
            <input
              type="checkbox"
              data-testid={`ai-include-${i}`}
              checked={!excluded.includes(i)}
              onChange={() => confirmDiscard(assist) && assist.toggleExclude(i)}
            />{" "}
            {e.request.method} {e.request.url}
          </label>
        </li>
      ))}
    </ul>
  );
  if (!p.ok) {
    return (
      <section>
        <p class="note warn" role="alert" data-testid="ai-preview-error">
          {p.error}
        </p>
        {exclusions}
      </section>
    );
  }
  const local = PROVIDERS[assist.settings.value.provider].group === "local";
  return (
    <section>
      <h2>Exactly what will be sent</h2>
      <ReviewNotice local={local} />
      <p data-testid="ai-preview-meta">
        <span data-testid="ai-preview-size" class={out.ok ? undefined : "warn"}>
          {out.bytes} of {p.byteCap} bytes
        </span>{" "}
        · output capped at {p.maxOutputTokens} tokens · {assist.secretsShown.value} secret value(s)
        redacted
      </p>
      {sc && (
        <p data-testid="ai-preview-scope">
          {sc.total - sc.cutBy - sc.missing - sc.excluded} of {sc.total} request(s), cap{" "}
          {MAX_EXCHANGES}
          {sc.cutBy > 0 && ` · ${sc.cutBy} newer left out by the cap`}
          {sc.excluded > 0 && ` · ${sc.excluded} left out (incognito or unknown tab)`}
          {sc.missing > 0 && ` · ${sc.missing} no longer in History`}
        </p>
      )}
      {p.truncated.map((t) => (
        <p key={t} class="note">
          {t}
        </p>
      ))}
      {exclusions}
      {assist.editNotice.value && (
        <p class="note warn" role="alert" data-testid="ai-edit-notice">
          {assist.editNotice.value}
        </p>
      )}
      {!out.ok && (
        <p class="note warn" role="alert" data-testid="ai-edit-error">
          {out.error}
        </p>
      )}
      <p>
        {assist.edited.value && (
          <span class="badge" data-testid="ai-edited-badge">
            Edited
          </span>
        )}{" "}
        <button
          type="button"
          data-testid="ai-reset"
          disabled={!assist.edited.value}
          onClick={() => assist.resetDraft()}
        >
          Reset to redacted
        </button>
      </p>
      <textarea
        class="ai-text ai-preview-edit"
        data-testid="ai-preview"
        aria-label="Prompt to send, editable"
        aria-describedby="ai-review-notice"
        spellcheck={false}
        disabled={assist.run.value.status === "sending"}
        rows={16}
        value={assist.text.value}
        onInput={(e) => assist.setDraft(e.currentTarget.value)}
      />
      <p>
        <label>
          <input
            type="checkbox"
            data-testid="ai-reviewed"
            aria-describedby="ai-review-notice"
            checked={assist.reviewed.value}
            onChange={(e) => assist.setReviewed(e.currentTarget.checked)}
          />{" "}
          I&apos;ve reviewed what will be sent
        </label>
      </p>
    </section>
  );
}

function Output({ assist }: { assist: Assist }) {
  const r = assist.run.value;
  if (r.status === "idle") return null;
  return (
    <section>
      <h2>Answer</h2>
      <p data-testid="ai-status" data-status={r.status}>
        {r.status === "sending" ? "Receiving…" : r.status}
        {r.dropped > 0 && ` · ${r.dropped} malformed stream event(s) dropped`}
        {r.capped && " · output capped: the rest of the answer was not read"}
      </p>
      {r.error && (
        <p class="note warn" role="alert" data-testid="ai-error">
          {r.error}
        </p>
      )}
      <pre class="ai-text" data-testid="ai-output">
        {r.output}
      </pre>
    </section>
  );
}

function Ask({ assist, ctx }: { assist: Assist; ctx: UiPluginTabContext }) {
  const s = assist.settings.value;
  const sending = assist.run.value.status === "sending";
  const [progress, setProgress] = useState<string | null>(null);
  const loader = useRef<AbortController | null>(null);
  useEffect(() => () => loader.current?.abort(), []);
  const preview = async () => {
    loader.current?.abort();
    const ctl = new AbortController();
    loader.current = ctl;
    const scope = assist.scope.value;
    const selection = assist.selection.value;
    setProgress("Loading…");
    try {
      const result = await loadScope({
        scope,
        selection,
        visible: visibleIds.peek(),
        fetchEntry: ctx.fetchEntry,
        signal: ctl.signal,
        onProgress: (done, total) => setProgress(`Loading ${done}/${total}…`),
      });
      // Cancelled, or the scope or selection changed while entries loaded.
      if (result.aborted || assist.scope.value !== scope || assist.selection.value !== selection) {
        return;
      }
      assist.previewScopeResult(result, credentialRules.value);
    } finally {
      if (loader.current === ctl) {
        loader.current = null;
        setProgress(null);
      }
    }
  };
  const scopeEmpty =
    assist.scope.value === "selected"
      ? assist.selection.value.length === 0
      : visibleIds.value.length === 0;
  const canSend =
    s.enabled &&
    (assist.token.value !== "" || PROVIDERS[s.provider].tokenOptional) &&
    assist.preview.value?.ok === true &&
    assist.outgoing.value.ok &&
    assist.reviewed.value &&
    !assist.stale.value &&
    !sending;
  return (
    <section>
      <h2>Question</h2>
      <p class="ai-presets">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid={`ai-preset-${p.id}`}
            onClick={() => confirmDiscard(assist) && assist.setQuestion(p.question)}
          >
            {p.label}
          </button>
        ))}
      </p>
      <textarea
        class="ai-question"
        data-testid="ai-question"
        rows={3}
        value={assist.question.value}
        onInput={(e) => {
          if (confirmDiscard(assist)) assist.setQuestion(e.currentTarget.value);
          else e.currentTarget.value = assist.question.value;
        }}
      />
      <p>
        <button
          type="button"
          data-testid="ai-preview-button"
          disabled={progress !== null || scopeEmpty}
          onClick={() => confirmDiscard(assist) && guard(preview())}
        >
          Preview prompt
        </button>{" "}
        {progress !== null && (
          <>
            <span data-testid="ai-loading">{progress}</span>{" "}
            <button type="button" onClick={() => loader.current?.abort()}>
              Cancel
            </button>{" "}
          </>
        )}
        <button
          type="button"
          class="primary"
          data-testid="ai-send"
          disabled={!canSend}
          title={
            !s.enabled
              ? "Enable Ask AI first"
              : assist.reviewed.value
                ? undefined
                : "Tick “I’ve reviewed what will be sent” first"
          }
          onClick={() => guard(assist.send())}
        >
          Send
        </button>{" "}
        {sending && (
          <button type="button" data-testid="ai-stop" onClick={() => assist.abort()}>
            Stop
          </button>
        )}
      </p>
      {assist.stale.value && (
        <p class="note warn" role="alert" data-testid="ai-stale">
          Selection changed — the preview below is out of date.{" "}
          <button
            type="button"
            data-testid="ai-rebuild"
            disabled={progress !== null || scopeEmpty}
            onClick={() => confirmDiscard(assist) && guard(preview())}
          >
            Rebuild preview
          </button>{" "}
          or use “Reset to redacted” to keep it as is.
        </p>
      )}
    </section>
  );
}

export function AiAssistPanel({ ctx }: { ctx: UiPluginTabContext }) {
  useEffect(() => {
    guard(ensureAssist());
  }, []);
  const assist = assistState.value;
  if (!assist) return <p class="settings">Loading…</p>;
  if (testPanelShouldThrow()) throw new Error("AI assist panel failed (test hook)");
  return (
    <div class="settings ai-assist" data-testid="ai-assist">
      <Settings assist={assist} />
      <Scope assist={assist} ctx={ctx} />
      <Ask assist={assist} ctx={ctx} />
      <Preview assist={assist} />
      <Output assist={assist} />
    </div>
  );
}
