/**
 * After Forward or Drop the selection moves to the next item at once. A second press that lands
 * within this window (a double-click, a key repeat) was meant for the item just handled, so it
 * must not act on the next one the user has not looked at.
 */
export const DOUBLE_PRESS_MS = 300;

let lastActionAt = Number.NEGATIVE_INFINITY;

/** Called when a Forward or Drop starts. */
export function noteAction(now: number = Date.now()): void {
  lastActionAt = now;
}

/** Called when the user picks an item on purpose (click, arrow key): the next action is theirs. */
export function noteUserSelection(): void {
  lastActionAt = Number.NEGATIVE_INFINITY;
}

/** True when an action now is probably an accidental repeat of the last one. */
export function isAccidentalRepeat(now: number = Date.now()): boolean {
  return now - lastActionAt < DOUBLE_PRESS_MS;
}
