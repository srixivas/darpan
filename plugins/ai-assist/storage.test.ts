import { describe, expect, it } from "vitest";
import { PROVIDERS } from "./src/gateway/registry";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  tokenKey,
  tokenSlot,
  clearToken,
  loadSettings,
  loadToken,
  saveSettings,
  saveToken,
  type StorageArea,
} from "./storage";

function memArea(): StorageArea & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get(key) {
      return data.has(key) ? { [key]: data.get(key) } : {};
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) data.set(k, v);
    },
    async getAll() {
      return Object.fromEntries(data);
    },
    async remove(key) {
      data.delete(key);
    },
  };
}

const stores = () => ({ session: memArea(), local: memArea() });

describe("settings", () => {
  it("is disabled by default", async () => {
    const s = stores();
    expect(await loadSettings(s.local)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.enabled).toBe(false);
    expect(DEFAULT_SETTINGS.persistToken).toBe(false);
  });

  it("keeps a model per provider with each provider's default", async () => {
    const s = stores();
    const loaded = await loadSettings(s.local);
    expect(loaded.models.openai).toBe(PROVIDERS.openai.defaultModel);
    expect(loaded.models.gemini).toBe(PROVIDERS.gemini.defaultModel);
    await saveSettings(s.local, { ...loaded, models: { ...loaded.models, openai: "my-model" } });
    const again = await loadSettings(s.local);
    expect(again.models.openai).toBe("my-model");
    expect(again.models.anthropic).toBe(PROVIDERS.anthropic.defaultModel);
    expect(JSON.stringify(s.local.data.get(SETTINGS_KEY))).not.toContain("token");
  });

  it("falls back to the default for an invalid stored model", async () => {
    const s = stores();
    s.local.data.set(SETTINGS_KEY, { models: { openai: "../bad", gemini: 7, other: "x" } });
    const loaded = await loadSettings(s.local);
    expect(loaded.models).toEqual(DEFAULT_SETTINGS.models);
  });

  it("keeps only a valid local base URL", async () => {
    const s = stores();
    expect((await loadSettings(s.local)).localBaseUrl).toBe("http://localhost:11434/v1");
    s.local.data.set(SETTINGS_KEY, { localBaseUrl: "http://127.0.0.1:1234/v1/" });
    expect((await loadSettings(s.local)).localBaseUrl).toBe("http://127.0.0.1:1234/v1");
    s.local.data.set(SETTINGS_KEY, { localBaseUrl: "http://example.com:1234/v1" });
    expect((await loadSettings(s.local)).localBaseUrl).toBe("http://localhost:11434/v1");
  });

  it("round-trips and normalises malformed values", async () => {
    const s = stores();
    await saveSettings(s.local, { ...DEFAULT_SETTINGS, enabled: true, provider: "gemini" });
    expect((await loadSettings(s.local)).provider).toBe("gemini");
    s.local.data.set(SETTINGS_KEY, { enabled: "yes", provider: "nope", models: 5 });
    expect(await loadSettings(s.local)).toEqual(DEFAULT_SETTINGS);
  });
});

const K = tokenKey("openai");

describe("token", () => {
  it("keys tokens per provider and per local host", () => {
    const base = { localBaseUrl: "http://localhost:11434/v1" };
    expect(tokenSlot({ ...base, provider: "openai" })).toBe("openai");
    expect(tokenSlot({ ...base, provider: "local" })).toBe("local:localhost:11434");
    expect(tokenSlot({ provider: "local", localBaseUrl: "http://127.0.0.1:1234/v1" })).toBe(
      "local:127.0.0.1:1234",
    );
    expect(tokenKey("openai")).toBe("aiAssist.token.openai");
  });

  it("defaults to session storage and never reads another provider's token", async () => {
    const s = stores();
    await saveToken(s, "openai", "tok-1", { persist: false });
    expect(s.session.data.get(K)).toBe("tok-1");
    expect(s.local.data.has(K)).toBe(false);
    expect(await loadToken(s, "openai", false)).toBe("tok-1");
    expect(await loadToken(s, "openrouter", false)).toBe("");
  });

  it("refuses local persistence without the explicit opt-in", async () => {
    const s = stores();
    await expect(saveToken(s, "openai", "tok-1", { persist: true })).rejects.toThrow(/opt-in/);
    expect(s.local.data.has(K)).toBe(false);
  });

  it("persists locally only with the explicit opt-in, and moves out of session", async () => {
    const s = stores();
    await saveToken(s, "openai", "tok-1", { persist: false });
    await saveToken(s, "openai", "tok-1", { persist: true, acknowledgedDiskWarning: true });
    expect(s.local.data.get(K)).toBe("tok-1");
    expect(s.session.data.has(K)).toBe(false);
    expect(await loadToken(s, "openai", true)).toBe("tok-1");
  });

  it("clear removes every token, legacy key included, and nothing else", async () => {
    const s = stores();
    s.session.data.set(K, "a");
    s.session.data.set(tokenKey("local:localhost:1"), "c");
    s.local.data.set("aiAssist.token", "b");
    s.local.data.set(SETTINGS_KEY, { enabled: false });
    await clearToken(s);
    expect([...s.session.data.keys(), ...s.local.data.keys()]).toEqual([SETTINGS_KEY]);
  });

  it("ignores non-string stored values", async () => {
    const s = stores();
    s.session.data.set(K, 42);
    expect(await loadToken(s, "openai", false)).toBe("");
  });
});
