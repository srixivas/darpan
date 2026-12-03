import type { ForwardResultDto, PausedItemDto } from "../../shared/dto";

import { reconcileDraft } from "./reconcile-draft";

/** Unsent edits by paused-item id. Only entries that differ from the original are kept. */
export type Drafts = ReadonlyMap<string, string>;

/** What the editor holds: the draft, else `original` (the item's raw message, loaded on demand). */
export function draftText(drafts: Drafts, item: PausedItemDto, original: string): string {
  return drafts.get(item.id) ?? original;
}

export function isEdited(drafts: Drafts, item: PausedItemDto): boolean {
  return drafts.has(item.id);
}

/** Another Darpan window holds an unsent edit this one can't send: forwarding here loses it. */
export function editedElsewhere(drafts: Drafts, item: PausedItemDto): boolean {
  return item.hasDraft;
}

/** What to tell the background: ids that gained a draft, then ids that lost one. */
export function draftChanges(
  reported: ReadonlySet<string>,
  now: ReadonlySet<string>,
): Array<{ id: string; edited: boolean }> {
  return [
    ...[...now].filter((id) => !reported.has(id)).map((id) => ({ id, edited: true })),
    ...[...reported].filter((id) => !now.has(id)).map((id) => ({ id, edited: false })),
  ];
}

export function setDraft(
  drafts: Drafts,
  item: PausedItemDto,
  text: string,
  original: string,
): Drafts {
  const next = new Map(drafts);
  const r = reconcileDraft(original, text);
  if (r.edited) next.set(item.id, r.text);
  else next.delete(item.id);
  return next;
}

/** The same map when every draft still has its item, so nothing downstream is notified. */
export function pruneDrafts(drafts: Drafts, queue: readonly PausedItemDto[]): Drafts {
  if (drafts.size === 0) return drafts;
  const live = new Set(queue.map((i) => i.id));
  const kept = [...drafts].filter(([id]) => live.has(id));
  return kept.length === drafts.size ? drafts : new Map(kept);
}

/** Rows keep their identity between messages, so the lowercase search text is built once per row. */
const searchText = new WeakMap<PausedItemDto, string>();

function searchTextOf(item: PausedItemDto): string {
  let text = searchText.get(item);
  if (text === undefined) {
    text = `${item.method} ${item.url} ${item.resourceType}`.toLowerCase();
    searchText.set(item, text);
  }
  return text;
}

export function filterQueue(queue: readonly PausedItemDto[], text: string): PausedItemDto[] {
  const q = text.trim().toLowerCase();
  if (q === "") return [...queue];
  return queue.filter((i) => searchTextOf(i).includes(q));
}

export function toggleId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Inclusive range between two ids in queue order; an unknown anchor selects just `to`. */
export function rangeIds(ordered: readonly string[], from: string, to: string): string[] {
  const a = ordered.indexOf(from);
  const b = ordered.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return ordered.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** The same set when every member is still queued, so nothing downstream is notified. */
export function pruneSelection(
  selected: ReadonlySet<string>,
  queueIds: readonly string[],
): ReadonlySet<string> {
  if (selected.size === 0) return selected;
  const live = new Set(queueIds);
  const kept = [...selected].filter((id) => live.has(id));
  return kept.length === selected.size ? selected : new Set(kept);
}

/** After the queue changes: keep the selection, else move to the item that took its place. */
export function selectAfterChange(
  prevIds: readonly string[],
  nextIds: readonly string[],
  selected: string | null,
): string | null {
  if (nextIds.length === 0) return null;
  if (selected !== null && nextIds.includes(selected)) return selected;
  if (selected === null) return nextIds[0] ?? null;
  const at = prevIds.indexOf(selected);
  const live = new Set(nextIds);
  const after = prevIds.slice(at + 1).find((id) => live.has(id));
  if (after !== undefined) return after;
  const before = prevIds
    .slice(0, Math.max(at, 0))
    .reverse()
    .find((id) => live.has(id));
  return before ?? nextIds[0] ?? null;
}

/** Splits action targets into those with an unsent edit and those without. */
export function splitByDraft(
  targets: readonly PausedItemDto[],
  drafts: Drafts,
): { edited: PausedItemDto[]; plain: PausedItemDto[] } {
  const edited = targets.filter((i) => drafts.has(i.id));
  return { edited, plain: targets.filter((i) => !drafts.has(i.id)) };
}

export type ResultLine = { id: string; label: string; text: string; error: boolean };

/** Warnings and errors of the results since the last action, labelled by what was forwarded. */
export function summarizeResults(
  results: readonly ForwardResultDto[],
  labels: ReadonlyMap<string, string>,
): { lines: ResultLine[]; okCount: number } {
  const lines: ResultLine[] = [];
  let okCount = 0;
  for (const r of results) {
    const label = labels.get(r.id) ?? r.id;
    for (const w of r.warnings) lines.push({ id: r.id, label, text: w, error: false });
    if (r.error) lines.push({ id: r.id, label, text: r.error, error: true });
    if (r.ok) okCount++;
  }
  return { lines, okCount };
}
