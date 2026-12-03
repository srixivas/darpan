import { signal } from "@preact/signals";
import {
  DEFAULT_CREDENTIAL_RULES,
  normalizeCredentialRules,
  type CredentialRules,
} from "../../shared/credentials";

export const CREDENTIAL_RULES_KEY = "darpan.credentialRules";

/** User-configured header/parameter overrides for credential detection. */
export const credentialRules = signal<CredentialRules>(DEFAULT_CREDENTIAL_RULES);

/** Normalizes, persists, and applies updated credential detection rules. */
export async function saveCredentialRules(next: CredentialRules): Promise<void> {
  const normalized = normalizeCredentialRules(next);
  await chrome.storage.local.set({ [CREDENTIAL_RULES_KEY]: normalized });
  credentialRules.value = normalized;
}

/** Restores credential detection rules to empty defaults and persists the reset. */
export async function resetCredentialRules(): Promise<void> {
  await saveCredentialRules(DEFAULT_CREDENTIAL_RULES);
}

/**
 * Loads stored credential rules and subscribes to `chrome.storage.onChanged` so
 * Settings and all open views stay in sync. Returns an unsubscribe callback.
 */
export async function initCredentialRules(): Promise<() => void> {
  let changedDuringLoad = false;
  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const change = changes[CREDENTIAL_RULES_KEY];
    if (area !== "local" || !change) return;
    changedDuringLoad = true;
    credentialRules.value = normalizeCredentialRules(change.newValue);
  };
  chrome.storage.onChanged.addListener(onStorage);

  try {
    const stored = await chrome.storage.local.get(CREDENTIAL_RULES_KEY);
    if (!changedDuringLoad) {
      credentialRules.value = normalizeCredentialRules(stored[CREDENTIAL_RULES_KEY]);
    }
  } catch {
    if (!changedDuringLoad) {
      credentialRules.value = DEFAULT_CREDENTIAL_RULES;
    }
  }

  return () => {
    chrome.storage.onChanged.removeListener(onStorage);
  };
}
