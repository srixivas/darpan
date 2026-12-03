import { signal } from "@preact/signals";

/** How long an optimistic Forward/Drop waits for the background before the row comes back. */
export const INFLIGHT_TIMEOUT_MS = 10_000;
/** After asking the background for its queue, rows it still holds wait this long to come back. */
export const RESYNC_GRACE_MS = 1_500;

/** The timeout timer of each waiting id (one timer may cover a whole batch). */
export const inflightTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** An id the background answered (or whose item left the queue) needs no timeout. */
export function clearInflightTimers(ids: Iterable<string>): void {
  for (const id of ids) {
    const timer = inflightTimers.get(id);
    if (timer === undefined) continue;
    inflightTimers.delete(id);
    // A shared timer stays armed while any id of its batch still waits on it.
    const shared = [...inflightTimers.values()].includes(timer);
    if (!shared) clearTimeout(timer);
  }
}

/**
 * Ids the user has forwarded or dropped that the background has not confirmed yet. They are hidden
 * from the queue at once, so a click takes effect before the round trip and rows never shift
 * under the pointer later. A refusal, an error or a timeout puts them back.
 */
export const inflight = signal<ReadonlySet<string>>(new Set());

export function addInflight(
  current: ReadonlySet<string>,
  ids: readonly string[],
): ReadonlySet<string> {
  if (ids.every((id) => current.has(id))) return current;
  return new Set([...current, ...ids]);
}

/** The same set when nothing in `ids` was in it, so nothing downstream is notified. */
export function removeInflight(
  current: ReadonlySet<string>,
  ids: Iterable<string>,
): ReadonlySet<string> {
  const next = new Set(current);
  let changed = false;
  for (const id of ids) changed = next.delete(id) || changed;
  return changed ? next : current;
}
