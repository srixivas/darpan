import { signal } from "@preact/signals";
import { parsePresets, savePreset, type FilterPreset } from "../../shared/filter/presets";

const KEY = "filterPresets";

/** The user's saved presets; built-ins live in shared. */
export const userPresets = signal<FilterPreset[]>([]);

export async function loadPresets(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get(KEY);
    userPresets.value = parsePresets(stored[KEY]);
  } catch {
    userPresets.value = [];
  }
}

export async function addPreset(name: string, query: string): Promise<void> {
  const next = savePreset(userPresets.value, name, query);
  userPresets.value = next;
  await chrome.storage.local.set({ [KEY]: next });
}

export async function removePreset(name: string): Promise<void> {
  const next = userPresets.value.filter((p) => p.name !== name);
  userPresets.value = next;
  await chrome.storage.local.set({ [KEY]: next });
}
