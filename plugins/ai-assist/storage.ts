import { isValidLocalBaseUrl, normalizeLocalBaseUrl } from "./src/gateway/local";
import {
  PROVIDER_IDS,
  PROVIDERS,
  isProviderId,
  isValidModel,
  type ProviderId,
} from "./src/gateway/registry";

/** The subset of a `chrome.storage` area the plugin uses, injectable for tests. */
export type StorageArea = {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
};

export type TokenStores = { session: StorageArea; local: StorageArea };

export type AiSettings = {
  enabled: boolean;
  provider: ProviderId;
  /** Model per provider, so switching provider keeps each one's choice. Never holds the token. */
  models: Record<ProviderId, string>;
  /** Base URL of the local OpenAI-compatible server; only localhost or 127.0.0.1. */
  localBaseUrl: string;
  /** The token sits in local storage (on disk) instead of session storage (memory). */
  persistToken: boolean;
};

export const SETTINGS_KEY = "aiAssist.settings";
export const TOKEN_KEY = "aiAssist.token";

export const DEFAULT_SETTINGS: Readonly<AiSettings> = {
  enabled: false,
  provider: "anthropic",
  models: defaultModels(),
  localBaseUrl: PROVIDERS.local.base,
  persistToken: false,
};

function defaultModels(): Record<ProviderId, string> {
  return Object.fromEntries(PROVIDER_IDS.map((id) => [id, PROVIDERS[id].defaultModel])) as Record<
    ProviderId,
    string
  >;
}

function loadModels(raw: unknown): Record<ProviderId, string> {
  const models = defaultModels();
  if (!isRecord(raw)) return models;
  for (const id of PROVIDER_IDS) {
    const m = raw[id];
    if (typeof m === "string" && isValidModel(m)) models[id] = m;
  }
  return models;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export async function loadSettings(local: StorageArea): Promise<AiSettings> {
  const raw = (await local.get(SETTINGS_KEY))[SETTINGS_KEY];
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS, models: defaultModels() };
  const provider = isProviderId(raw["provider"]) ? raw["provider"] : DEFAULT_SETTINGS.provider;
  return {
    enabled: raw["enabled"] === true,
    provider,
    models: loadModels(raw["models"]),
    localBaseUrl:
      typeof raw["localBaseUrl"] === "string" && isValidLocalBaseUrl(raw["localBaseUrl"])
        ? normalizeLocalBaseUrl(raw["localBaseUrl"])
        : PROVIDERS.local.base,
    persistToken: raw["persistToken"] === true,
  };
}

export async function saveSettings(local: StorageArea, settings: AiSettings): Promise<void> {
  await local.set({ [SETTINGS_KEY]: settings });
}

export type SaveTokenOptions =
  { persist: false } | { persist: true; acknowledgedDiskWarning?: boolean };

/** Session storage by default; local storage only after the user accepted the on-disk warning. */
export async function saveToken(
  stores: TokenStores,
  token: string,
  opts: SaveTokenOptions,
): Promise<void> {
  if (opts.persist && opts.acknowledgedDiskWarning !== true) {
    throw new Error("Saving the token to disk needs the explicit opt-in");
  }
  const [target, other] = opts.persist
    ? [stores.local, stores.session]
    : [stores.session, stores.local];
  await target.set({ [TOKEN_KEY]: token });
  await other.remove(TOKEN_KEY);
}

export async function loadToken(stores: TokenStores, persist: boolean): Promise<string> {
  const area = persist ? stores.local : stores.session;
  const raw = (await area.get(TOKEN_KEY))[TOKEN_KEY];
  return typeof raw === "string" ? raw : "";
}

export async function clearToken(stores: TokenStores): Promise<void> {
  await Promise.all([stores.session.remove(TOKEN_KEY), stores.local.remove(TOKEN_KEY)]);
}
