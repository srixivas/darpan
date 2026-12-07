import { computed, signal } from "@preact/signals";
import type { CredentialRules } from "../../src/shared/credentials";
import type { LlmExchange } from "../../src/shared/llm";
import { hasAccess, requestAccess, revokeAccess, type PermissionsApi } from "./permissions";
import { buildAiPrompt, MAX_EXCHANGES, type AiPrompt } from "./prompt";
import type { AiScope, ScopeResult } from "./scope";
import { GatewayError, type Gateway } from "./src/gateway/gateway";
import { isValidLocalBaseUrl, normalizeLocalBaseUrl } from "./src/gateway/local";
import { PROVIDERS, isValidModel, type ProviderId } from "./src/gateway/registry";
import {
  DEFAULT_SETTINGS,
  clearToken,
  loadSettings,
  loadToken,
  saveSettings,
  saveToken,
  type AiSettings,
  type TokenStores,
} from "./storage";

export type AssistDeps = {
  permissions: PermissionsApi;
  stores: TokenStores;
  gateway: Gateway;
};

export type RunState = {
  status: "idle" | "sending" | "done" | "error" | "aborted";
  /** Plain text; rendered as a text node, never as markup. */
  output: string;
  dropped: number;
  error?: string;
};

const MAX_OUTPUT_CHARS = 200_000;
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
  const currentModel = computed(() => settings.value.models[settings.value.provider]);
  let inFlight: AbortController | null = null;

  const baseFor = (s: AiSettings): string | undefined =>
    PROVIDERS[s.provider].userBase ? s.localBaseUrl : undefined;
  const originsFor = (s: AiSettings): readonly string[] =>
    PROVIDERS[s.provider].originsFor(baseFor(s) ?? PROVIDERS[s.provider].base);

  const update = async (patch: Partial<AiSettings>) => {
    settings.value = { ...settings.value, ...patch };
    await saveSettings(deps.stores.local, settings.value);
  };

  async function load(): Promise<void> {
    const s = await loadSettings(deps.stores.local);
    settings.value = s;
    // Access revoked from chrome://extensions means the plugin is off.
    if (s.enabled && !(await hasAccess(deps.permissions, originsFor(s)))) {
      await update({ enabled: false });
    }
    if (settings.value.enabled) token.value = await loadToken(deps.stores, s.persistToken);
    loaded.value = true;
  }

  /** Call straight from the click handler: Chrome needs the user gesture for the prompt. */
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
    token.value = await loadToken(deps.stores, settings.value.persistToken);
    return true;
  }

  async function disable(): Promise<void> {
    abort();
    token.value = "";
    preview.value = null;
    settingsError.value = null;
    await clearToken(deps.stores);
    await revokeAccess(deps.permissions, originsFor(settings.value));
    await update({ enabled: false, persistToken: false });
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
      settingsError.value = "Use http://localhost:<port> or http://127.0.0.1:<port>";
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
    await saveToken(
      deps.stores,
      token.value,
      persist ? { persist: true, acknowledgedDiskWarning: acknowledged } : { persist: false },
    );
    await update({ persistToken: persist });
    return true;
  }

  function setSelection(ids: readonly number[]): void {
    selection.value = ids;
    preview.value = null;
  }

  function addToSelection(id: number): void {
    if (selection.value.includes(id) || selection.value.length >= MAX_EXCHANGES) return;
    setSelection([...selection.value, id]);
  }

  function removeFromSelection(id: number): void {
    setSelection(selection.value.filter((x) => x !== id));
  }

  function setScope(next: AiScope): void {
    scope.value = next;
    preview.value = null;
  }

  function setQuestion(text: string): void {
    question.value = text;
    preview.value = null;
  }

  function previewScopeResult(result: ScopeResult, rules?: CredentialRules): void {
    const { exchanges, ...summary } = result;
    buildPreview(exchanges, rules);
    previewScope.value = summary;
  }

  function buildPreview(exchanges: readonly LlmExchange[], rules?: CredentialRules): void {
    previewScope.value = null;
    preview.value = buildAiPrompt({
      exchanges,
      question: question.value,
      ...(rules ? { rules } : {}),
    });
  }

  function abort(): void {
    inFlight?.abort();
    inFlight = null;
  }

  /** Sends exactly the previewed text. Only an explicit Send click calls this. */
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
    if (inFlight) return;
    const ctl = new AbortController();
    inFlight = ctl;
    run.value = { status: "sending", output: "", dropped: 0 };
    const base = baseFor(s);
    let status: RunState["status"] = "done";
    let error: string | undefined;
    try {
      const chunks = deps.gateway.send({
        providerId: s.provider,
        model: s.models[s.provider],
        prompt: p.text,
        maxOutputTokens: p.maxOutputTokens,
        token: token.value,
        ...(base !== undefined ? { base } : {}),
        signal: ctl.signal,
      });
      for await (const chunk of chunks) {
        const cur = run.value;
        if (chunk.type === "dropped") run.value = { ...cur, dropped: cur.dropped + 1 };
        else if (cur.output.length < MAX_OUTPUT_CHARS) {
          run.value = { ...cur, output: (cur.output + chunk.text).slice(0, MAX_OUTPUT_CHARS) };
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
    previewScopeResult,
    send,
    abort,
  };
}
