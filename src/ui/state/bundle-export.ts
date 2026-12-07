import { signal } from "@preact/signals";
import type { HistoryEntryDto } from "../../shared/dto";
import { BUNDLE_ENTRY_CAP, type BundleInput } from "../../shared/bundle";

/** The History entry the export dialog was opened on; null while it is closed. */
export const bundleDialogFor = signal<number | null>(null);

export type BundleScope = "selected" | "filter";
export type BundleFormatChoice = "json" | "markdown";

/** Ids to export in History order (oldest first); the filtered view keeps the oldest `cap` and says how many newer ones are cut. */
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

export type LoadOptions = {
  onProgress?: (done: number, total: number) => void;
  /** Stops reading further entries, e.g. when the dialog is closed. */
  signal?: AbortSignal;
};

/**
 * Reads entries one at a time (the background answers one `getEntry` per id). Read-only.
 * An entry without a recorded incognito flag stays unknown and is never exported: tab ids are
 * reused, so asking the tab now would say nothing about the tab it was captured in.
 */
export async function loadBundleInputs(
  ids: readonly number[],
  fetchEntry: EntryFetcher,
  opts: LoadOptions = {},
): Promise<{ inputs: BundleInput[]; missing: number; aborted: boolean }> {
  const inputs: BundleInput[] = [];
  let missing = 0;
  for (const [i, id] of ids.entries()) {
    if (opts.signal?.aborted) return { inputs, missing, aborted: true };
    const entry = await fetchEntry(id);
    if (!entry) missing++;
    else inputs.push(entryToBundleInput(entry, entry.incognito));
    opts.onProgress?.(i + 1, ids.length);
  }
  return { inputs, missing, aborted: opts.signal?.aborted === true };
}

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
