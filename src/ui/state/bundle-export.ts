import { signal } from "@preact/signals";
import type { HistoryEntryDto } from "../../shared/dto";
import { BUNDLE_ENTRY_CAP, type BundleInput } from "../../shared/bundle";

/** The History entry the export dialog was opened on; null while it is closed. */
export const bundleDialogFor = signal<number | null>(null);

export type BundleScope = "selected" | "filter";
export type BundleFormatChoice = "json" | "markdown";

/** Ids to export, newest last as in History; the filtered view is cut at `cap` and says so. */
export function scopeIds(
  scope: BundleScope,
  selectedId: number | null,
  visible: readonly number[],
  cap = BUNDLE_ENTRY_CAP,
): { ids: number[]; cutBy: number } {
  if (scope === "selected") return { ids: selectedId === null ? [] : [selectedId], cutBy: 0 };
  return { ids: visible.slice(0, cap), cutBy: Math.max(0, visible.length - cap) };
}

export function entryToBundleInput(
  entry: HistoryEntryDto,
  incognito: boolean | undefined,
): BundleInput {
  return {
    request: entry.request,
    ...(entry.response ? { response: entry.response } : {}),
    ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
    ...(entry.error === undefined ? {} : { error: entry.error }),
    startedAt: entry.startedAt,
    ...(incognito === undefined ? {} : { incognito }),
  };
}

export function bundleFileName(at: Date, format: BundleFormatChoice): string {
  const stamp = at
    .toISOString()
    .replace(/\.\d+Z$/, "")
    .replace(/[-:]/g, "")
    .replace("T", "-");
  return `darpan-bundle-${stamp}.${format === "json" ? "json" : "md"}`;
}

export type EntryFetcher = (id: number) => Promise<HistoryEntryDto | null>;
/** True or false when the tab can be asked; undefined when it cannot (the entry is then excluded). */
export type IncognitoLookup = (tabId: number | undefined) => Promise<boolean | undefined>;

/** Reads entries one at a time (the background answers one `getEntry` per id). Read-only. */
export async function loadBundleInputs(
  ids: readonly number[],
  fetchEntry: EntryFetcher,
  isIncognito: IncognitoLookup,
): Promise<{ inputs: BundleInput[]; missing: number }> {
  const inputs: BundleInput[] = [];
  let missing = 0;
  for (const id of ids) {
    const entry = await fetchEntry(id);
    if (!entry) {
      missing++;
      continue;
    }
    // Recorded at capture time; entries without it (older, or not yet known) ask the tab itself.
    const incognito = entry.incognito ?? (await isIncognito(entry.tabId));
    inputs.push(entryToBundleInput(entry, incognito));
  }
  return { inputs, missing };
}

/** A tab that is gone, or an id that may since belong to another tab, cannot vouch: unknown. */
export const tabIsIncognito: IncognitoLookup = async (tabId) => {
  if (tabId === undefined || typeof chrome === "undefined" || !chrome.tabs) return undefined;
  try {
    return (await chrome.tabs.get(tabId)).incognito;
  } catch {
    return undefined;
  }
};

/** Saves text through a Blob URL and a download link; needs no extra permission. */
export function downloadText(name: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
