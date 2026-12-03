import { signal } from "@preact/signals";
import type { PausedItemDto, RawTextDto } from "../../shared/dto";
import type { UiToBg } from "../../shared/messages";
import { intercept, selectedId } from "./intercept-state";

/**
 * The raw message of the one item being looked at. The queue carries none: it would cost every
 * window a copy of every body, so it is fetched when an item is shown and replaced when another
 * is.
 */
export const loadedRaw = signal<RawTextDto | null>(null);

/** Selection must settle this long before its raw is asked for (holding j/k asks once). */
export const RAW_DEBOUNCE_MS = 80;

/** What has been asked for, so a re-render does not ask again. */
let requested = "";
let timer: ReturnType<typeof setTimeout> | undefined;
const waiters = new Map<string, Array<(text: RawTextDto | null) => void>>();

const isCurrent = (item: PausedItemDto): boolean => {
  const loaded = loadedRaw.peek();
  return loaded !== null && loaded.id === item.id && loaded.rev >= item.rev;
};

/** The loaded text for `item`, possibly one revision behind while a newer one is on its way. */
export function rawFor(item: PausedItemDto): RawTextDto | null {
  const loaded = loadedRaw.value;
  return loaded !== null && loaded.id === item.id ? loaded : null;
}

function ask(item: PausedItemDto, send: (msg: UiToBg) => void): void {
  const key = `${item.id}@${item.rev}`;
  if (key === requested) return;
  requested = key;
  send({ type: "intercept.getRaw", id: item.id });
}

/**
 * Asks for the raw text of the shown item once its selection has settled. The returned function
 * cancels a request still waiting out the delay.
 */
export function requestRaw(item: PausedItemDto, send: (msg: UiToBg) => void): () => void {
  clearTimeout(timer);
  if (isCurrent(item)) return () => undefined;
  // Cancel this request's own timer: a later request's timer must survive an earlier cleanup.
  const mine = setTimeout(() => {
    if (timer === mine) timer = undefined;
    if (selectedId.peek() === item.id && !isCurrent(item)) ask(item, send);
  }, RAW_DEBOUNCE_MS);
  timer = mine;
  return () => clearTimeout(mine);
}

/** The raw text now, for an action on an item that may not be on screen (resolves null if gone). */
export function fetchRaw(
  item: PausedItemDto,
  send: (msg: UiToBg) => void,
): Promise<RawTextDto | null> {
  const loaded = loadedRaw.peek();
  if (loaded !== null && isCurrent(item)) return Promise.resolve(loaded);
  return new Promise((resolve) => {
    waiters.set(item.id, [...(waiters.get(item.id) ?? []), resolve]);
    ask(item, send);
  });
}

/** A reply. One for an item that left the queue or the selection meanwhile is not kept. */
export function acceptRaw(id: string, text: RawTextDto | null): void {
  const wanted = waiters.get(id);
  waiters.delete(id);
  wanted?.forEach((resolve) => resolve(text));
  const queued = intercept.peek().queue.some((i) => i.id === id);
  if (text === null || !queued) {
    requested = "";
    if (loadedRaw.peek()?.id === id) loadedRaw.value = null;
    return;
  }
  if (id !== selectedId.peek()) return;
  loadedRaw.value = text;
}

/** An error reply may have been for a raw request: allow asking again. */
export function forgetRequest(): void {
  requested = "";
}

/** A new connection or a resync: nothing held or asked for before it can be trusted. */
export function resetRaw(): void {
  requested = "";
  clearTimeout(timer);
  loadedRaw.value = null;
  for (const [, list] of waiters) list.forEach((resolve) => resolve(null));
  waiters.clear();
}
