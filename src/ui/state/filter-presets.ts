import { signal } from "@preact/signals";
import { parsePresets, savePreset, type FilterPreset } from "../../shared/filter/presets";

const KEY = "filterPresets";

/** The user's saved presets; built-ins live in shared. */
export const userPresets = signal<FilterPreset[]>([]);

const LOCK = "darpan-filter-presets";

// Every window of the extension shares one origin, so a Web Lock serializes the
// read-modify-write across windows; each operation starts from what storage holds now.
// Without Web Locks, operations at least queue within this window.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(op: () => Promise<T>): Promise<T> => {
  if (typeof navigator !== "undefined" && navigator.locks) return navigator.locks.request(LOCK, op);
  const run = queue.then(op, op);
  queue = run.catch(() => undefined);
  return run;
};

async function stored(): Promise<FilterPreset[]> {
  try {
    const got = await chrome.storage.local.get(KEY);
    return parsePresets(got[KEY]);
  } catch {
    return [];
  }
}

/** Why the last save or delete failed, or null. */
export const presetError = signal<string | null>(null);

/** Writes first and shows the result after, so the list never shows a preset that was not kept. */
async function update(change: (list: FilterPreset[]) => FilterPreset[]): Promise<boolean> {
  try {
    const next = change(await stored());
    await chrome.storage.local.set({ [KEY]: next });
    userPresets.value = next;
    presetError.value = null;
    return true;
  } catch {
    presetError.value = "Could not save presets";
    return false;
  }
}

export const loadPresets = (): Promise<void> =>
  serial(async () => {
    userPresets.value = await stored();
  });

export const addPreset = (name: string, query: string): Promise<boolean> =>
  serial(() => update((list) => savePreset(list, name, query)));

export const removePreset = (name: string): Promise<boolean> =>
  serial(() => update((list) => list.filter((p) => p.name !== name)));
