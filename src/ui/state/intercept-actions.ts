import type { PausedItemDto } from "../../shared/dto";
import { MAX_IDS, MAX_RAW_CHARS } from "../../shared/messages";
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

/** Sends one item. `withDraft` false forwards the original even when an edit exists. */
function sendForward(item: PausedItemDto, interceptResponse = false, withDraft = true): void {
  const want = (interceptResponse || wantResponse.value.has(item.id)) && item.stage === "request";
  const raw = withDraft && drafts.value.has(item.id) ? draftText(drafts.value, item) : undefined;
  if (raw !== undefined && raw.length > MAX_RAW_CHARS) {
    // The protocol would reject it; say so here instead of silently doing nothing.
    results.value = [
      ...results.value,
      { id: item.id, ok: false, warnings: [], error: "Edited message is over 10 MB; not sent" },
    ];
    return;
  }
  send({
    type: "intercept.forward",
    id: item.id,
    ...(raw !== undefined ? { raw } : {}),
    ...(want ? { interceptResponse: true } : {}),
  });
}

export function forward(item: PausedItemDto, interceptResponse = false): void {
  beginAction();
  sendForward(item, interceptResponse);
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

type Plan = { all: boolean; disable: boolean; withDrafts: boolean };

/**
 * Items that need their own message (an edit to send, or a response to intercept) go first, then
 * the rest in bulk, so no per-item choice is lost.
 */
function execute(ids: readonly string[], plan: Plan): void {
  const live = intercept.value.queue.filter((i) => ids.includes(i.id));
  const single = (i: PausedItemDto): boolean =>
    (plan.withDrafts && drafts.value.has(i.id)) ||
    (i.stage === "request" && wantResponse.value.has(i.id));
  const individual = live.filter(single);
  beginAction();
  for (const item of individual) sendForward(item, false, plan.withDrafts);
  if (plan.all) send({ type: "intercept.forwardAll" });
  else
    chunked(
      "forwardMany",
      live.filter((i) => !single(i)).map((i) => i.id),
    );
  if (plan.disable) send({ type: "intercept.set", requests: false });
}

/** Forwards a set of items; when some have unsent edits, asks which version to send first. */
export function forwardMany(ids: readonly string[], all = false, disable = false): void {
  const targets = intercept.value.queue.filter((i) => ids.includes(i.id));
  const { edited } = splitByDraft(targets, drafts.value);
  if (edited.length > 0) {
    bulkConfirm.value = { ids: [...ids], all, disable, editedCount: edited.length };
    return;
  }
  execute(ids, { all, disable, withDrafts: true });
}

/** Turning request interception off forwards what is queued, so unsent edits need a decision. */
export function disableRequests(): void {
  forwardMany(
    intercept.value.queue.map((i) => i.id),
    false,
    true,
  );
}

export function resolveBulk(choice: "edited" | "originals" | "cancel"): void {
  const pending = bulkConfirm.value;
  bulkConfirm.value = null;
  if (!pending || choice === "cancel") return;
  execute(pending.ids, {
    all: pending.all,
    disable: pending.disable,
    withDrafts: choice === "edited",
  });
}
