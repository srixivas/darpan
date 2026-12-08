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
  getAll(): Promise<Record<string, unknown>>;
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
/** Every token key starts with this; the bare prefix is the pre-release single-token key. */
export const TOKEN_KEY_PREFIX = "aiAssist.token";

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
  return parseSettings((await local.get(SETTINGS_KEY))[SETTINGS_KEY]);
}

/** Normalises stored settings; anything malformed falls back to the default. */
export function parseSettings(raw: unknown): AiSettings {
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

/**
 * Which token a setting uses: one per provider, and one per local server host, so a key typed for
 * one provider is never sent to another (also when another page switches provider).
 */
export function tokenSlot(settings: Pick<AiSettings, "provider" | "localBaseUrl">): string {
  if (settings.provider !== "local") return settings.provider;
  return `local:${new URL(settings.localBaseUrl).host}`;
}

export function tokenKey(slot: string): string {
  return `${TOKEN_KEY_PREFIX}.${slot}`;
}

export type SaveTokenOptions =
  { persist: false } | { persist: true; acknowledgedDiskWarning?: boolean };

/** Session storage by default; local storage only after the user accepted the on-disk warning. */
export async function saveToken(
  stores: TokenStores,
  slot: string,
  token: string,
  opts: SaveTokenOptions,
): Promise<void> {
  if (opts.persist && opts.acknowledgedDiskWarning !== true) {
    throw new Error("Saving the token to disk needs the explicit opt-in");
  }
  const [target, other] = opts.persist
    ? [stores.local, stores.session]
    : [stores.session, stores.local];
  const key = tokenKey(slot);
  await target.set({ [key]: token });
  await other.remove(key);
}

export async function loadToken(
  stores: TokenStores,
  slot: string,
  persist: boolean,
): Promise<string> {
  const area = persist ? stores.local : stores.session;
  const key = tokenKey(slot);
  const raw = (await area.get(key))[key];
  return typeof raw === "string" ? raw : "";
}

export const isTokenKey = (key: string): boolean =>
  key === TOKEN_KEY_PREFIX || key.startsWith(`${TOKEN_KEY_PREFIX}.`);

/** Removes every provider's token from both areas. */
export async function clearToken(stores: TokenStores): Promise<void> {
  await Promise.all(
    [stores.session, stores.local].map(async (area) => {
      const keys = Object.keys(await area.getAll()).filter(isTokenKey);
      await Promise.all(keys.map((k) => area.remove(k)));
    }),
  );
}
