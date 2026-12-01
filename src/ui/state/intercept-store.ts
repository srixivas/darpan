import type { PausedItemDto } from "../../shared/dto";

/** Unsent edits by paused-item id. Only entries that differ from the original are kept. */
export type Drafts = ReadonlyMap<string, string>;

export function draftText(drafts: Drafts, item: PausedItemDto): string {
  return drafts.get(item.id) ?? item.raw;
}

export function isEdited(drafts: Drafts, item: PausedItemDto): boolean {
  return drafts.has(item.id);
}

export function setDraft(drafts: Drafts, item: PausedItemDto, text: string): Drafts {
  const next = new Map(drafts);
  if (text === item.raw) next.delete(item.id);
  else next.set(item.id, text);
  return next;
}

export function pruneDrafts(drafts: Drafts, queue: readonly PausedItemDto[]): Drafts {
  const live = new Set(queue.map((i) => i.id));
  return new Map([...drafts].filter(([id]) => live.has(id)));
}

export function filterQueue(queue: readonly PausedItemDto[], text: string): PausedItemDto[] {
  const q = text.trim().toLowerCase();
  if (q === "") return [...queue];
  return queue.filter((i) => `${i.method} ${i.url} ${i.resourceType}`.toLowerCase().includes(q));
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

export function pruneSelection(
  selected: ReadonlySet<string>,
  queueIds: readonly string[],
): Set<string> {
  const live = new Set(queueIds);
  return new Set([...selected].filter((id) => live.has(id)));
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
