import { MAX_IDS } from "../../shared/messages";
import type { PausedItemDto } from "../../shared/dto";
import { send } from "./bg-client";
import { draftText, isEdited } from "./intercept-store";
import { drafts, lastResult } from "./intercept-state";

export function forward(item: PausedItemDto, interceptResponse = false): void {
  lastResult.value = null;
  const edited = isEdited(drafts.value, item);
  send({
    type: "intercept.forward",
    id: item.id,
    ...(edited ? { raw: draftText(drafts.value, item) } : {}),
    ...(interceptResponse && item.stage === "request" ? { interceptResponse: true } : {}),
  });
}

export function drop(item: PausedItemDto): void {
  lastResult.value = null;
  send({ type: "intercept.drop", id: item.id });
}

export function forwardAll(): void {
  lastResult.value = null;
  send({ type: "intercept.forwardAll" });
}

/** Bulk actions are chunked to the protocol's per-message id limit. */
export function bulk(kind: "forwardMany" | "dropMany", ids: readonly string[]): void {
  lastResult.value = null;
  for (let i = 0; i < ids.length; i += MAX_IDS) {
    send({ type: `intercept.${kind}`, ids: ids.slice(i, i + MAX_IDS) });
  }
}
