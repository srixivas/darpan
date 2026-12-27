import { computed, signal } from "@preact/signals";
import type { CredentialRules } from "../../src/shared/credentials";
import type { LlmExchange } from "../../src/shared/llm";
import { hasAccess, requestAccess, revokeAccess, type PermissionsApi } from "./permissions";
import { checkOutgoing, maskedNotice, remaskEdited } from "./edit";
import { buildAiPrompt, MAX_EXCHANGES, type AiPrompt } from "./prompt";
import type { AiScope, ScopeResult } from "./scope";
import { GatewayError, type Gateway } from "./src/gateway/gateway";
import { isValidLocalBaseUrl, normalizeLocalBaseUrl } from "./src/gateway/local";
import { PROVIDERS, isValidModel, type ProviderId } from "./src/gateway/registry";
import {
  DEFAULT_SETTINGS,
  clearToken,
  SETTINGS_KEY,
  isTokenKey,
  loadSettings,
  loadToken,
  parseSettings,
  saveSettings,
  saveToken,
  tokenKey,
  tokenSlot,
  type AiSettings,
  type TokenStores,
} from "./storage";

export type StorageChanges = Record<string, { oldValue?: unknown; newValue?: unknown }>;

export type AssistDeps = {
  permissions: PermissionsApi;
  stores: TokenStores;
  gateway: Gateway;
  /** `chrome.storage.onChanged`: other Darpan pages share the settings and tokens. */
  subscribe?: (listener: (changes: StorageChanges, area: string) => void) => () => void;
  /** `chrome.permissions.onRemoved`: access can be taken away from chrome://extensions. */
  onAccessRemoved?: (listener: (origins: readonly string[]) => void) => () => void;
};

export type RunState = {
  status: "idle" | "sending" | "done" | "error" | "aborted";
  /** Plain text; rendered as a text node, never as markup. */
  output: string;
  dropped: number;
  /** The answer hit the output cap and the rest was not read. */
  capped?: boolean;
  error?: string;
};

export const MAX_OUTPUT_CHARS = 200_000;
/** A stream that is mostly garbage is not an answer: stop reading it. */
export const MAX_DROPPED = 100;
const IDLE_RUN: RunState = { status: "idle", output: "", dropped: 0 };

export type Assist = ReturnType<typeof createAssist>;

/** Plugin state and actions. No network, permission or token access happens while disabled. */
export function createAssist(deps: AssistDeps) {
  const settings = signal<AiSettings>({ ...DEFAULT_SETTINGS });
  const loaded = signal(false);
  const token = signal("");
  const pending = signal(false);
  const settingsError = signal<string | null>(null);
  const selection = signal<readonly number[]>([]);
  const question = signal("");
  const scope = signal<AiScope>("selected");
  const preview = signal<AiPrompt | null>(null);
  /** How the previewed scope was loaded, for the preview to state; null without a preview. */
  const previewScope = signal<Omit<ScopeResult, "exchanges"> | null>(null);
  const run = signal<RunState>(IDLE_RUN);
  /** The captured exchanges behind the preview, so a per-request exclusion can rebuild it. */
  const source = signal<readonly LlmExchange[]>([]);
  /** Indices into `source` the user left out of the prompt. */
  const excluded = signal<readonly number[]>([]);
  /** The user's edited prompt; null while the textarea still shows the redacted original. */
  const draft = signal<string | null>(null);
  /** Set when an edit was re-masked and the send was stopped. */
  const editNotice = signal<string | null>(null);
  let listening = false;
  let sourceRules: CredentialRules | undefined;
  const generated = computed(() => (preview.value?.ok ? preview.value.text : ""));
  /** Exactly what Send transmits, and what the textarea shows. */
  const text = computed(() => draft.value ?? generated.value);
  const edited = computed(() => draft.value !== null);
  /** Distinct secret values the shown text stands for, which edits and re-masking can change. */
  const secretsShown = computed(() => {
    const p = preview.value;
    if (!p?.ok) return 0;
    if (draft.value === null) return p.secretCount;
    return new Set(draft.value.match(/<secret-\d+>/g)).size;
  });
  const outgoing = computed(() => checkOutgoing(text.value));
  /** The reviewed box is only valid for this provider, this exact text and these exclusions. */
  const reviewKey = computed(() =>
    JSON.stringify([settings.value.provider, text.value, excluded.value]),
  );
  /** The selection changed after the user edited the preview; Send waits for a rebuild or Reset. */
  const stale = signal(false);
  const ackKey = signal<string | null>(null);
  const reviewed = computed(() => ackKey.value === reviewKey.value);
  // Changes to the text, exclusions and provider also clear the box outright, so undoing one does
  // not re-tick it.
  const currentModel = computed(() => settings.value.models[settings.value.provider]);
  let inFlight: AbortController | null = null;
  /** Bumped whenever the token is dropped, so a read that started before is discarded. */
  let tokenGen = 0;

  const baseFor = (s: AiSettings): string | undefined =>
    PROVIDERS[s.provider].userBase ? s.localBaseUrl : undefined;
  const originsFor = (s: AiSettings): readonly string[] =>
    PROVIDERS[s.provider].originsFor(baseFor(s) ?? PROVIDERS[s.provider].base);

  const update = async (patch: Partial<AiSettings>) => {
    // The review box belongs to one provider: switching it starts a new review.
    if (patch.provider !== undefined && patch.provider !== settings.value.provider) {
      ackKey.value = null;
    }
    settings.value = { ...settings.value, ...patch };
    await saveSettings(deps.stores.local, settings.value);
  };

  /** Reads the token for the current setting; nothing is read while the plugin is off. */
  async function refreshToken(): Promise<void> {
    const s = settings.value;
    if (!s.enabled) return;
    const gen = tokenGen;
    const value = await loadToken(deps.stores, tokenSlot(s), s.persistToken);
    const now = settings.value;
    if (
      gen === tokenGen &&
      now.enabled &&
      tokenSlot(now) === tokenSlot(s) &&
      now.persistToken === s.persistToken
    ) {
      token.value = value;
    }
  }

  function forgetToken(): void {
    abort();
    tokenGen++;
    token.value = "";
    clearPreview();
  }

  /**
   * Keeps this page in step with the others (side panel, dashboard): when another page turns the
   * plugin off or switches provider, this page stops any send and drops the token it held.
   */
  function onStorageChange(changes: StorageChanges, area: string): void {
    const change = area === "local" ? changes[SETTINGS_KEY] : undefined;
    if (change) {
      const prev = settings.value;
      const next = parseSettings(change.newValue);
      // Echoes of this page's own writes change nothing: keep the same object for subscribers.
      if (JSON.stringify(next) !== JSON.stringify(prev)) settings.value = next;
      const slotChanged = tokenSlot(prev) !== tokenSlot(next);
      if (slotChanged) ackKey.value = null;
      if ((prev.enabled && !next.enabled) || slotChanged) forgetToken();
      if (
        next.enabled &&
        (!prev.enabled || slotChanged || prev.persistToken !== next.persistToken)
      ) {
        void refreshToken();
      }
    }
    if (Object.keys(changes).some(isTokenKey)) {
      const s = settings.value;
      if (!s.enabled) token.value = "";
      else if (tokenKey(tokenSlot(s)) in changes) void refreshToken();
    }
  }

  /** Access is gone (revoked outside Darpan): off, exactly as if turned off here. */
  async function turnOffAfterRevoke(): Promise<void> {
    forgetToken();
    await clearToken(deps.stores);
    await update({ enabled: false, persistToken: false });
    token.value = "";
  }

  async function load(): Promise<void> {
    const s = await loadSettings(deps.stores.local);
    // Listen only once settings loaded, and only once: a failed load can be retried safely.
    if (!listening) {
      listening = true;
      deps.subscribe?.(onStorageChange);
      deps.onAccessRemoved?.((origins) => {
        const cur = settings.value;
        if (cur.enabled && originsFor(cur).some((o) => origins.includes(o))) {
          void turnOffAfterRevoke();
        }
      });
    }
    settings.value = s;
    if (s.enabled && !(await hasAccess(deps.permissions, originsFor(s)))) {
      await turnOffAfterRevoke();
    }
    await refreshToken();
    loaded.value = true;
  }

  /**
   * Call straight from the click handler. `chrome.permissions.request` only works during the
   * user gesture, so it must be the first call made, with no await before it: `requestAccess`
   * calls it synchronously.
   */
  async function enable(): Promise<boolean> {
    settingsError.value = null;
    pending.value = true;
    const res = await requestAccess(deps.permissions, originsFor(settings.value));
    pending.value = false;
    if (!res.ok) {
      settingsError.value = res.error;
      return false;
    }
    await update({ enabled: true });
    await refreshToken();
    return true;
  }

  async function disable(): Promise<void> {
    forgetToken();
    settingsError.value = null;
    await clearToken(deps.stores);
    await revokeAccess(deps.permissions, originsFor(settings.value));
    await update({ enabled: false, persistToken: false });
    token.value = "";
  }

  function setProvider(id: ProviderId): void {
    if (settings.value.enabled) return;
    void update({ provider: id });
  }

  /** Only while off: the granted host must match the URL requests go to. */
  function setLocalBaseUrl(raw: string): boolean {
    if (settings.value.enabled) return false;
    const url = normalizeLocalBaseUrl(raw);
    if (!isValidLocalBaseUrl(url)) {
      settingsError.value =
        "Use http://localhost or http://127.0.0.1, with an optional port (not 0)";
      return false;
    }
    settingsError.value = null;
    void update({ localBaseUrl: url });
    return true;
  }

  function setModel(model: string): boolean {
    if (!isValidModel(model)) {
      settingsError.value = "Model names use letters, digits and . _ : / - only";
      return false;
    }
    settingsError.value = null;
    void update({ models: { ...settings.value.models, [settings.value.provider]: model } });
    return true;
  }

  async function setToken(value: string): Promise<void> {
    if (!settings.value.enabled) return;
    const trimmed = value.trim();
    token.value = trimmed;
    await saveToken(
      deps.stores,
      tokenSlot(settings.value),
      trimmed,
      settings.value.persistToken
        ? { persist: true, acknowledgedDiskWarning: true }
        : { persist: false },
    );
  }

  /** Moving the token to disk needs `acknowledged`, the user's answer to the warning. */
  async function setPersist(persist: boolean, acknowledged: boolean): Promise<boolean> {
    if (!settings.value.enabled) return false;
    if (persist && !acknowledged) return false;
    const value = token.value;
    // Settings first: the token write notifies every page, and they must read it from the new area.
    await update({ persistToken: persist });
    await saveToken(
      deps.stores,
      tokenSlot(settings.value),
      value,
      persist ? { persist: true, acknowledgedDiskWarning: acknowledged } : { persist: false },
    );
    return true;
  }

  /** Drops the preview and everything derived from it, including the user's edits. */
  function clearPreview(): void {
    preview.value = null;
    source.value = [];
    excluded.value = [];
    draft.value = null;
    editNotice.value = null;
    ackKey.value = null;
    stale.value = false;
  }

  function setSelection(ids: readonly number[]): void {
    selection.value = ids;
    clearPreview();
  }

  function addToSelection(id: number): void {
    if (selection.value.includes(id) || selection.value.length >= MAX_EXCHANGES) return;
    if (edited.value) {
      // "Ask AI" must not throw away the user's edits: keep the preview, mark it out of date.
      selection.value = [...selection.value, id];
      stale.value = true;
      ackKey.value = null;
      return;
    }
    setSelection([...selection.value, id]);
  }

  function removeFromSelection(id: number): void {
    setSelection(selection.value.filter((x) => x !== id));
  }

  function setScope(next: AiScope): void {
    scope.value = next;
    clearPreview();
  }

  function setQuestion(text: string): void {
    question.value = text;
    clearPreview();
  }

  function previewScopeResult(result: ScopeResult, rules?: CredentialRules): void {
    const { exchanges, ...summary } = result;
    buildPreview(exchanges, rules);
    previewScope.value = summary;
  }

  function buildPreview(exchanges: readonly LlmExchange[], rules?: CredentialRules): void {
    previewScope.value = null;
    source.value = exchanges;
    sourceRules = rules;
    excluded.value = [];
    rebuild();
  }

  /** Regenerates the redacted prompt from the kept exchanges; manual edits are discarded. */
  function rebuild(): void {
    const skip = new Set(excluded.value);
    preview.value = buildAiPrompt({
      exchanges: source.value.filter((_, i) => !skip.has(i)),
      question: question.value,
      ...(sourceRules ? { rules: sourceRules } : {}),
    });
    draft.value = null;
    editNotice.value = null;
    ackKey.value = null;
    stale.value = false;
  }

  /**
   * Leaves one request out of (or back in) the prompt. The text is rebuilt from the redacted
   * originals, so manual edits are discarded; the UI confirms first when there are any.
   */
  function toggleExclude(index: number): void {
    if (index < 0 || index >= source.value.length) return;
    excluded.value = excluded.value.includes(index)
      ? excluded.value.filter((i) => i !== index)
      : [...excluded.value, index];
    rebuild();
  }

  /** Typing in the preview. Text equal to the redacted original is not an edit. */
  function setDraft(value: string): void {
    draft.value = value === generated.value ? null : value;
    editNotice.value = null;
    ackKey.value = null;
  }

  function resetDraft(): void {
    stale.value = false;
    draft.value = null;
    editNotice.value = null;
    ackKey.value = null;
  }

  function setReviewed(on: boolean): void {
    ackKey.value = on ? reviewKey.value : null;
  }

  function abort(): void {
    inFlight?.abort();
    inFlight = null;
  }

  /**
   * Sends exactly the text the preview shows. Only an explicit Send click calls this. Edited text
   * is masked again first; if that changes anything nothing is sent, the preview takes the masked
   * text, and the user reviews it and sends again.
   */
  async function send(): Promise<void> {
    const p = preview.value;
    const s = settings.value;
    const fail = (error: string) => {
      run.value = { status: "error", output: "", dropped: 0, error };
    };
    if (!s.enabled) return fail("Turn on AI assist first");
    if (token.value === "" && !PROVIDERS[s.provider].tokenOptional) {
      return fail("Enter an API token first");
    }
    if (!p?.ok) return fail("Preview the prompt first");
    if (stale.value) return fail("Selection changed: rebuild the preview first");
    if (!reviewed.value) return fail("Confirm you have reviewed what will be sent");
    const outgoingText = text.value;
    const check = checkOutgoing(outgoingText);
    if (!check.ok) return fail(check.error);
    if (draft.value !== null) {
      const re = remaskEdited(outgoingText, sourceRules);
      if (re.masked > 0) {
        draft.value = re.text;
        editNotice.value = maskedNotice(re.masked);
        ackKey.value = null;
        return;
      }
    }
    if (inFlight) return;
    const ctl = new AbortController();
    inFlight = ctl;
    run.value = { status: "sending", output: "", dropped: 0 };
    // The grant can be gone without any event reaching this page: check right before sending.
    if (!(await hasAccess(deps.permissions, originsFor(s)))) {
      if (inFlight === ctl) inFlight = null;
      await turnOffAfterRevoke();
      return fail("Access to the provider was removed; turn AI assist on again");
    }
    if (ctl.signal.aborted) {
      run.value = { ...run.value, status: "aborted" };
      return;
    }
    const base = baseFor(s);
    let status: RunState["status"] = "done";
    let error: string | undefined;
    try {
      const chunks = deps.gateway.send({
        providerId: s.provider,
        model: s.models[s.provider],
        prompt: outgoingText,
        maxOutputTokens: p.maxOutputTokens,
        token: token.value,
        ...(base !== undefined ? { base } : {}),
        signal: ctl.signal,
      });
      for await (const chunk of chunks) {
        const cur = run.value;
        if (chunk.type === "dropped") {
          run.value = { ...cur, dropped: cur.dropped + 1 };
          if (cur.dropped + 1 >= MAX_DROPPED) {
            status = "error";
            error = "The provider sent too many malformed stream events";
            break;
          }
          continue;
        }
        const output = (cur.output + chunk.text).slice(0, MAX_OUTPUT_CHARS);
        run.value = { ...cur, output };
        if (output.length >= MAX_OUTPUT_CHARS) {
          // Leaving the loop closes the stream: nothing past the cap is read.
          run.value = { ...run.value, capped: true };
          break;
        }
      }
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "aborted") status = "aborted";
      else {
        status = "error";
        error = err instanceof GatewayError ? err.message : "Unexpected error";
      }
    }
    if (inFlight === ctl) inFlight = null;
    run.value = { ...run.value, status, ...(error !== undefined ? { error } : {}) };
  }

  return {
    settings,
    loaded,
    token,
    pending,
    settingsError,
    selection,
    question,
    scope,
    preview,
    previewScope,
    run,
    source,
    excluded,
    text,
    edited,
    stale,
    secretsShown,
    outgoing,
    editNotice,
    reviewed,
    currentModel,
    load,
    enable,
    disable,
    setProvider,
    setModel,
    setLocalBaseUrl,
    setToken,
    setPersist,
    setSelection,
    addToSelection,
    removeFromSelection,
    setQuestion,
    setScope,
    buildPreview,
    toggleExclude,
    setDraft,
    resetDraft,
    setReviewed,
    previewScopeResult,
    send,
    abort,
  };
}
