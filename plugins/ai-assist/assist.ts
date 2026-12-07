import { signal } from "@preact/signals";
import type { CredentialRules } from "../../src/shared/credentials";
import type { LlmExchange } from "../../src/shared/llm";
import {
  hasProviderAccess,
  requestProviderAccess,
  revokeProviderAccess,
  type PermissionsApi,
} from "./permissions";
import { buildAiPrompt, MAX_EXCHANGES, type AiPrompt } from "./prompt";
import { PROVIDERS, buildProviderRequest, isValidModel, type ProviderId } from "./providers";
import { sendToProvider, type FetchLike } from "./send";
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
  fetch: FetchLike;
  timeoutMs: number;
  /** Test builds only. */
  baseOverride?: string;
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
  const preview = signal<AiPrompt | null>(null);
  const run = signal<RunState>(IDLE_RUN);
  let inFlight: AbortController | null = null;

  const update = async (patch: Partial<AiSettings>) => {
    settings.value = { ...settings.value, ...patch };
    await saveSettings(deps.stores.local, settings.value);
  };

  async function load(): Promise<void> {
    const s = await loadSettings(deps.stores.local);
    settings.value = s;
    // Access revoked from chrome://extensions means the plugin is off.
    if (s.enabled && !(await hasProviderAccess(deps.permissions, s.provider))) {
      await update({ enabled: false });
    }
    if (settings.value.enabled) token.value = await loadToken(deps.stores, s.persistToken);
    loaded.value = true;
  }

  /** Call straight from the click handler: Chrome needs the user gesture for the prompt. */
  async function enable(): Promise<boolean> {
    settingsError.value = null;
    pending.value = true;
    const res = await requestProviderAccess(deps.permissions, settings.value.provider);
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
    await revokeProviderAccess(deps.permissions, settings.value.provider);
    await update({ enabled: false, persistToken: false });
  }

  function setProvider(id: ProviderId): void {
    if (settings.value.enabled) return;
    void update({ provider: id, model: PROVIDERS[id].defaultModel });
  }

  function setModel(model: string): boolean {
    if (!isValidModel(model)) {
      settingsError.value = "Model names use letters, digits and . _ : / - only";
      return false;
    }
    settingsError.value = null;
    void update({ model });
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

  function setQuestion(text: string): void {
    question.value = text;
    preview.value = null;
  }

  function buildPreview(exchanges: readonly LlmExchange[], rules?: CredentialRules): void {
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
    if (token.value === "") return fail("Enter an API token first");
    if (!p?.ok) return fail("Preview the prompt first");
    if (inFlight) return;
    const ctl = new AbortController();
    inFlight = ctl;
    run.value = { status: "sending", output: "", dropped: 0 };
    const request = buildProviderRequest(s.provider, {
      prompt: p.text,
      model: s.model,
      maxOutputTokens: p.maxOutputTokens,
      token: token.value,
      ...(deps.baseOverride !== undefined ? { baseOverride: deps.baseOverride } : {}),
    });
    const result = await sendToProvider({
      fetch: deps.fetch,
      provider: s.provider,
      request,
      token: token.value,
      timeoutMs: deps.timeoutMs,
      signal: ctl.signal,
      onOutput: (out) => {
        const cur = run.value;
        if (out.type === "dropped") run.value = { ...cur, dropped: cur.dropped + 1 };
        if (out.type === "text" && cur.output.length < MAX_OUTPUT_CHARS) {
          run.value = { ...cur, output: (cur.output + out.text).slice(0, MAX_OUTPUT_CHARS) };
        }
      },
    });
    if (inFlight === ctl) inFlight = null;
    const cur = run.value;
    run.value =
      result.status === "error"
        ? { ...cur, status: "error", error: result.message }
        : { ...cur, status: result.status };
  }

  return {
    settings,
    loaded,
    token,
    pending,
    settingsError,
    selection,
    question,
    preview,
    run,
    load,
    enable,
    disable,
    setProvider,
    setModel,
    setToken,
    setPersist,
    setSelection,
    addToSelection,
    removeFromSelection,
    setQuestion,
    buildPreview,
    send,
    abort,
  };
}
