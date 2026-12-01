import type { PausedItemDto } from "../../shared/dto";
import { MAX_IDS } from "../../shared/messages";
import { send } from "./bg-client";
import {
  bulkConfirm,
  drafts,
  intercept,
  resultLabels,
  results,
  wantResponse,
} from "./intercept-state";
import { draftText, splitByDraft } from "./intercept-store";

/** Results stay on screen until the next action starts; labels outlive the queue entries. */
function beginAction(): void {
  results.value = [];
  resultLabels.value = new Map(intercept.value.queue.map((i) => [i.id, `${i.method} ${i.url}`]));
}

export function forward(item: PausedItemDto, interceptResponse = false): void {
  beginAction();
  sendForward(item, interceptResponse);
}

function sendForward(item: PausedItemDto, interceptResponse = false): void {
  const want = (interceptResponse || wantResponse.value.has(item.id)) && item.stage === "request";
  send({
    type: "intercept.forward",
    id: item.id,
    ...(drafts.value.has(item.id) ? { raw: draftText(drafts.value, item) } : {}),
    ...(want ? { interceptResponse: true } : {}),
  });
}

export function drop(item: PausedItemDto): void {
  beginAction();
  send({ type: "intercept.drop", id: item.id });
}

function chunked(kind: "forwardMany" | "dropMany", ids: readonly string[]): void {
  for (let i = 0; i < ids.length; i += MAX_IDS) {
    send({ type: `intercept.${kind}`, ids: ids.slice(i, i + MAX_IDS) });
  }
}

export function dropMany(ids: readonly string[]): void {
  beginAction();
  chunked("dropMany", ids);
}

/** Forwards a set of items; when some have unsent edits, asks which version to send first. */
export function forwardMany(ids: readonly string[], all = false): void {
  const targets = intercept.value.queue.filter((i) => ids.includes(i.id));
  const { edited } = splitByDraft(targets, drafts.value);
  if (edited.length > 0) {
    bulkConfirm.value = { ids: [...ids], all, editedCount: edited.length };
    return;
  }
  sendBulk(ids, all);
}

function sendBulk(ids: readonly string[], all: boolean): void {
  beginAction();
  if (all) send({ type: "intercept.forwardAll" });
  else chunked("forwardMany", ids);
}

export function resolveBulk(choice: "edited" | "originals" | "cancel"): void {
  const pending = bulkConfirm.value;
  bulkConfirm.value = null;
  if (!pending || choice === "cancel") return;
  if (choice === "originals") return sendBulk(pending.ids, pending.all);
  // Items that left the queue meanwhile are skipped; the rest are forwarded as they are now.
  const live = intercept.value.queue.filter((i) => pending.ids.includes(i.id));
  const { edited, plain } = splitByDraft(live, drafts.value);
  beginAction();
  for (const item of edited) sendForward(item);
  chunked(
    "forwardMany",
    plain.map((i) => i.id),
  );
}
