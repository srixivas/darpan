import { batch } from "@preact/signals";
import type { ForwardResultDto } from "../../shared/dto";
import { addInflight, INFLIGHT_TIMEOUT_MS, inflight, removeInflight } from "./inflight";
import { results, selectedId } from "./intercept-state";
import { selectAfterChange } from "./intercept-store";
import { shownIds } from "./queue-view";

export const NO_REPLY = "No reply from the background; try again";

/**
 * Hides `ids` from the queue now and moves the selection to the row that takes their place. After
 * the timeout, ids still waiting come back with an error so no row stays hidden for good.
 */
export function markInflight(ids: readonly string[]): void {
  if (ids.length === 0) return;
  batch(() => {
    const before = shownIds.value;
    inflight.value = addInflight(inflight.value, ids);
    const chosen = selectAfterChange(before, shownIds.value, selectedId.value);
    if (chosen !== selectedId.value) selectedId.value = chosen;
  });
  setTimeout(() => rollbackInflight(NO_REPLY, ids), INFLIGHT_TIMEOUT_MS);
}

/** Puts rows back (all waiting ones when `ids` is omitted) and says why in the results. */
export function rollbackInflight(message: string, ids?: readonly string[]): void {
  const waiting = inflight.value;
  const back = (ids ?? [...waiting]).filter((id) => waiting.has(id));
  if (back.length === 0) return;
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
  batch(() => {
    results.value = [...results.value, result];
    if (!result.ok) inflight.value = removeInflight(inflight.value, [result.id]);
  });
}
