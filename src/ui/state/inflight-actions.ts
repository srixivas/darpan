import { batch } from "@preact/signals";
import type { ForwardResultDto } from "../../shared/dto";
import {
  addInflight,
  clearInflightTimers,
  INFLIGHT_TIMEOUT_MS,
  inflight,
  inflightTimers,
  removeInflight,
  RESYNC_GRACE_MS,
} from "./inflight";
import { checkedIds, results, selectedId } from "./intercept-state";
import { selectAfterChange } from "./intercept-store";
import { shownIds } from "./queue-view";

export const NO_REPLY = "No reply from the background; try again";

let requestResync: () => void = () => undefined;

/** Registers how to ask the background for the real queue (set by the connection module). */
export function onInflightTimeout(fn: () => void): void {
  requestResync = fn;
}

/**
 * Hides `ids` from the queue now and moves the selection to the row that takes their place. A row
 * the background has not answered for in time is not assumed lost: the real queue is asked for,
 * and only rows it still holds come back, with an error.
 */
export function markInflight(ids: readonly string[]): void {
  if (ids.length === 0) return;
  batch(() => {
    const before = shownIds.value;
    inflight.value = addInflight(inflight.value, ids);
    const hidden = new Set(ids);
    // A hidden row can no longer be ticked: a bulk action must not reach it.
    const ticked = checkedIds.value;
    if (ids.some((id) => ticked.has(id))) {
      checkedIds.value = new Set([...ticked].filter((id) => !hidden.has(id)));
    }
    const chosen = selectAfterChange(before, shownIds.value, selectedId.value);
    if (chosen !== selectedId.value) selectedId.value = chosen;
  });
  const timer = setTimeout(() => {
    requestResync();
    setTimeout(() => rollbackInflight(NO_REPLY, ids), RESYNC_GRACE_MS);
  }, INFLIGHT_TIMEOUT_MS);
  for (const id of ids) inflightTimers.set(id, timer);
}

/** Puts rows back (all waiting ones when `ids` is omitted) and says why in the results. */
export function rollbackInflight(message: string, ids?: readonly string[]): void {
  const waiting = inflight.value;
  const back = (ids ?? [...waiting]).filter((id) => waiting.has(id));
  if (back.length === 0) return;
  clearInflightTimers(back);
  batch(() => {
    inflight.value = removeInflight(waiting, back);
    results.value = [
      ...results.value,
      ...back.map((id) => ({ id, ok: false, warnings: [], error: message })),
    ];
  });
}

/** A reply for one item: a refusal brings its row back; success waits for the queue to drop it. */
export function acceptResult(result: ForwardResultDto): void {
  clearInflightTimers([result.id]);
  batch(() => {
    results.value = [...results.value, result];
    if (!result.ok) inflight.value = removeInflight(inflight.value, [result.id]);
  });
}
