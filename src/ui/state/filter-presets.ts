import { signal } from "@preact/signals";
import { parsePresets, savePreset, type FilterPreset } from "../../shared/filter/presets";

const KEY = "filterPresets";

/** The user's saved presets; built-ins live in shared. */
export const userPresets = signal<FilterPreset[]>([]);

// Operations run one at a time and each starts from what storage holds now, so a slow load cannot
// overwrite a newer save, and another panel's save is not lost to a stale list.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(op: () => Promise<T>): Promise<T> => {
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

async function update(change: (list: FilterPreset[]) => FilterPreset[]): Promise<void> {
  const next = change(await stored());
  userPresets.value = next;
  await chrome.storage.local.set({ [KEY]: next });
}

export const loadPresets = (): Promise<void> =>
  serial(async () => {
    userPresets.value = await stored();
  });

export const addPreset = (name: string, query: string): Promise<void> =>
  serial(() => update((list) => savePreset(list, name, query)));

export const removePreset = (name: string): Promise<void> =>
  serial(() => update((list) => list.filter((p) => p.name !== name)));
