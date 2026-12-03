import { signal } from "@preact/signals";
import type { PausedItemDto, RawTextDto } from "../../shared/dto";
import type { UiToBg } from "../../shared/messages";
import { intercept } from "./intercept-state";

/**
 * The raw message of the one item being looked at. The queue carries none: it would cost every
 * window a copy of every body, so it is fetched when an item is shown and replaced when another
 * is.
 */
export const loadedRaw = signal<RawTextDto | null>(null);

/** What has been asked for, so a re-render does not ask again. */
let requested = "";

/** The loaded text for `item`, possibly one revision behind while a newer one is on its way. */
export function rawFor(item: PausedItemDto): RawTextDto | null {
  const loaded = loadedRaw.value;
  return loaded !== null && loaded.id === item.id ? loaded : null;
}

/** Asks for the raw text unless this revision of the item is already loaded or requested. */
export function requestRaw(item: PausedItemDto, send: (msg: UiToBg) => void): void {
  const loaded = loadedRaw.peek();
  if (loaded !== null && loaded.id === item.id && loaded.rev >= item.rev) return;
  const key = `${item.id}@${item.rev}`;
  if (key === requested) return;
  requested = key;
  send({ type: "intercept.getRaw", id: item.id });
}

/** A reply. One for an item that has left the queue meanwhile (or `null`) is not worth keeping. */
export function acceptRaw(id: string, text: RawTextDto | null): void {
  if (text === null || !intercept.peek().queue.some((i) => i.id === id)) {
    requested = "";
    if (loadedRaw.peek()?.id === id) loadedRaw.value = null;
    return;
  }
  loadedRaw.value = text;
}

/** A new connection: nothing asked for before it is outstanding any more. */
export function resetRaw(): void {
  requested = "";
}
