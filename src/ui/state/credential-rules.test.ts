import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CREDENTIAL_RULES } from "../../shared/credentials";
import {
  CREDENTIAL_RULES_KEY,
  credentialRules,
  initCredentialRules,
  resetCredentialRules,
  saveCredentialRules,
} from "./credential-rules";

type StorageListener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;

let store: Record<string, unknown>;
let listeners: StorageListener[];

beforeEach(() => {
  store = {};
  listeners = [];
  credentialRules.value = DEFAULT_CREDENTIAL_RULES;
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (o: Record<string, unknown>) => void Object.assign(store, o),
      },
      onChanged: {
        addListener: (fn: StorageListener) => listeners.push(fn),
        removeListener: (fn: StorageListener) => {
          listeners = listeners.filter((f) => f !== fn);
        },
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("credential-rules", () => {
  it("loads and normalizes rules from chrome.storage.local", async () => {
    store[CREDENTIAL_RULES_KEY] = {
      extraHeaders: [" X-Custom-Auth ", "x-custom-auth"],
      excludedHeaders: ["X-Request-Id"],
      extraParams: ["pin"],
      excludedParams: [],
    };
    const stop = await initCredentialRules();
    expect(credentialRules.value).toEqual({
      extraHeaders: ["x-custom-auth"],
      excludedHeaders: ["x-request-id"],
      extraParams: ["pin"],
      excludedParams: [],
    });
    stop();
  });

  it("saves and resets rules in storage", async () => {
    await saveCredentialRules({
      extraHeaders: ["X-Secret"],
      excludedHeaders: [],
      extraParams: ["auth_code"],
      excludedParams: [],
    });
    expect(store[CREDENTIAL_RULES_KEY]).toEqual({
      extraHeaders: ["x-secret"],
      excludedHeaders: [],
      extraParams: ["auth_code"],
      excludedParams: [],
    });

    await resetCredentialRules();
    expect(credentialRules.value).toEqual(DEFAULT_CREDENTIAL_RULES);
    expect(store[CREDENTIAL_RULES_KEY]).toEqual(DEFAULT_CREDENTIAL_RULES);
  });

  it("syncs when chrome.storage.onChanged fires in local area", async () => {
    const stop = await initCredentialRules();
    for (const fn of listeners) {
      fn(
        {
          [CREDENTIAL_RULES_KEY]: {
            newValue: {
              extraHeaders: ["X-Synced"],
              excludedHeaders: [],
              extraParams: [],
              excludedParams: [],
            },
          },
        },
        "local",
      );
    }
    expect(credentialRules.value.extraHeaders).toEqual(["x-synced"]);
    stop();
  });

  it("falls back to defaults when chrome.storage.local.get rejects", async () => {
    credentialRules.value = {
      extraHeaders: ["x-stale"],
      excludedHeaders: [],
      extraParams: [],
      excludedParams: [],
    };
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async () => {
            throw new Error("storage unavailable");
          },
          set: async () => undefined,
        },
        onChanged: {
          addListener: (fn: StorageListener) => listeners.push(fn),
          removeListener: (fn: StorageListener) => {
            listeners = listeners.filter((f) => f !== fn);
          },
        },
      },
    });
    const stop = await initCredentialRules();
    expect(credentialRules.value).toEqual(DEFAULT_CREDENTIAL_RULES);
    stop();
  });

  it("ignores non-local storage changes and removes listener on stop()", async () => {
    const stop = await initCredentialRules();
    expect(listeners).toHaveLength(1);

    for (const fn of listeners) {
      fn(
        {
          [CREDENTIAL_RULES_KEY]: {
            newValue: {
              extraHeaders: ["X-Sync-Area"],
              excludedHeaders: [],
              extraParams: [],
              excludedParams: [],
            },
          },
        },
        "sync",
      );
    }
    expect(credentialRules.value).toEqual(DEFAULT_CREDENTIAL_RULES);

    stop();
    expect(listeners).toHaveLength(0);
    for (const fn of listeners) {
      fn({ [CREDENTIAL_RULES_KEY]: { newValue: { extraHeaders: ["X-After-Stop"] } } }, "local");
    }
    expect(credentialRules.value).toEqual(DEFAULT_CREDENTIAL_RULES);
  });

  it("does not update signal when chrome.storage.local.set rejects", async () => {
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async () => ({}),
          set: async () => {
            throw new Error("quota exceeded");
          },
        },
        onChanged: {
          addListener: (fn: StorageListener) => listeners.push(fn),
          removeListener: (fn: StorageListener) => {
            listeners = listeners.filter((f) => f !== fn);
          },
        },
      },
    });
    await expect(
      saveCredentialRules({
        extraHeaders: ["x-fail"],
        excludedHeaders: [],
        extraParams: [],
        excludedParams: [],
      }),
    ).rejects.toThrow("quota exceeded");
    expect(credentialRules.value).toEqual(DEFAULT_CREDENTIAL_RULES);
  });
});
