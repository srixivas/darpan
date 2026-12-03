import type { PausedItemDto } from "../../shared/dto";
import { MAX_IDS, MAX_RAW_CHARS } from "../../shared/messages";
import { isAccidentalRepeat, noteAction } from "./action-guard";
import { send } from "./bg-client";
import { markInflight } from "./inflight-actions";
import { liveQueue } from "./queue-view";
import {
  bulkConfirm,
  drafts,
  elsewhereConfirm,
  intercept,
  resultLabels,
  results,
  wantResponse,
} from "./intercept-state";
import { editedElsewhere, splitByDraft } from "./intercept-store";
import { flushPendingEdit } from "./pending-edit";

/**
 * Results stay on screen until the next action starts; labels outlive the queue entries. Only the
 * items acted on are labelled, so a single click does not walk the whole queue.
 */
function beginAction(items: readonly PausedItemDto[]): void {
  results.value = [];
  resultLabels.value = new Map(items.map((i) => [i.id, `${i.method} ${i.url}`]));
}

const inQueue = (ids: readonly string[]): PausedItemDto[] => {
  const wanted = new Set(ids);
  return liveQueue.peek().filter((i) => wanted.has(i.id));
};

/**
 * Sends one item. `withDraft` false forwards the original even when an edit exists. Returns
 * false when the item was refused locally and stays paused.
 */
function sendForward(item: PausedItemDto, interceptResponse = false, withDraft = true): boolean {
  const want = (interceptResponse || wantResponse.value.has(item.id)) && item.stage === "request";
  const raw = withDraft ? drafts.value.get(item.id) : undefined;
  if (raw !== undefined && raw.length > MAX_RAW_CHARS) {
    // The protocol would reject it; say so here instead of silently doing nothing.
    results.value = [
      ...results.value,
      { id: item.id, ok: false, warnings: [], error: "Edited message is over 10 MB; not sent" },
    ];
    return false;
  }
  send({
    type: "intercept.forward",
    id: item.id,
    ...(raw !== undefined ? { raw } : {}),
    ...(want ? { interceptResponse: true } : {}),
  });
  return true;
}

/** Whether to hold the action: another window's unsent edit would be lost, so ask first. */
function askFirst(item: PausedItemDto, action: "forward" | "drop", interceptResponse = false) {
  if (!editedElsewhere(drafts.value, item)) return false;
  elsewhereConfirm.value = { item, action, interceptResponse };
  return true;
}

export function forward(item: PausedItemDto, interceptResponse = false): void {
  if (isAccidentalRepeat()) return;
  flushPendingEdit();
  if (askFirst(item, "forward", interceptResponse)) return;
  beginAction([item]);
  if (sendForward(item, interceptResponse)) {
    markInflight([item.id]);
    noteAction();
  }
}

export function drop(item: PausedItemDto): void {
  if (isAccidentalRepeat()) return;
  flushPendingEdit();
  if (askFirst(item, "drop")) return;
  beginAction([item]);
  send({ type: "intercept.drop", id: item.id });
  markInflight([item.id]);
  noteAction();
}

/** The user's answer to "the edit in another window will be lost". */
export function resolveElsewhere(go: boolean): void {
  const pending = elsewhereConfirm.value;
  elsewhereConfirm.value = null;
  if (!pending || !go) return;
  // It may have been released from another window while the question was open.
  const item = intercept.value.queue.find((i) => i.id === pending.item.id);
  if (!item) return;
  beginAction([item]);
  if (pending.action === "drop") {
    send({ type: "intercept.drop", id: item.id });
    markInflight([item.id]);
  } else if (sendForward(item, pending.interceptResponse)) markInflight([item.id]);
}

function chunked(kind: "forwardMany" | "dropMany", ids: readonly string[]): void {
  for (let i = 0; i < ids.length; i += MAX_IDS) {
    send({ type: `intercept.${kind}`, ids: ids.slice(i, i + MAX_IDS) });
  }
}

export function dropMany(ids: readonly string[]): void {
  flushPendingEdit();
  const targets = inQueue(ids);
  const elsewhere = targets.filter((i) => editedElsewhere(drafts.value, i)).length;
  if (elsewhere > 0) {
    bulkConfirm.value = {
      action: "drop",
      ids: [...ids],
      all: false,
      disable: false,
      editedCount: 0,
      elsewhereCount: elsewhere,
    };
    return;
  }
  beginAction(targets);
  chunked("dropMany", ids);
  markInflight(targets.map((i) => i.id));
}

type Plan = { all: boolean; disable: boolean; withDrafts: boolean };

/**
 * Items that need their own message (an edit to send, or a response to intercept) go first, then
 * the rest in bulk, so no per-item choice is lost.
 */
function execute(ids: readonly string[], plan: Plan): void {
  const live = inQueue(ids);
  const single = (i: PausedItemDto): boolean =>
    (plan.withDrafts && drafts.value.has(i.id)) ||
    (i.stage === "request" && wantResponse.value.has(i.id));
  const individual = live.filter(single);
  beginAction(live);
  const sent = individual.filter((i) => sendForward(i, false, plan.withDrafts));
  const refused = individual.length - sent.length;
  const rest = live.filter((i) => !single(i)).map((i) => i.id);
  const hide = [...sent.map((i) => i.id), ...rest];
  // A refused item must stay paused with its error, so nothing that releases the whole queue or
  // turns interception off may follow.
  if (refused > 0) {
    chunked("forwardMany", rest);
    return markInflight(hide);
  }
  // forwardAll would clear a response flag an individual forward has just set, so it is only used
  // when there is nothing individual to protect.
  if (plan.all && individual.length === 0) {
    send({ type: "intercept.forwardAll" });
    return markInflight(hide);
  }
  chunked("forwardMany", rest);
  if (plan.all || plan.disable) send({ type: "intercept.set", requests: false });
  markInflight(hide);
}

/** Forwards a set of items; when some have unsent edits, asks which version to send first. */
export function forwardMany(ids: readonly string[], all = false, disable = false): void {
  flushPendingEdit();
  const targets = inQueue(ids);
  const { edited } = splitByDraft(targets, drafts.value);
  const elsewhere = targets.filter((i) => editedElsewhere(drafts.value, i)).length;
  if (edited.length > 0 || elsewhere > 0) {
    bulkConfirm.value = {
      action: "forward",
      ids: [...ids],
      all,
      disable,
      editedCount: edited.length,
      elsewhereCount: elsewhere,
    };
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

export function resolveBulk(choice: "edited" | "originals" | "drop" | "cancel"): void {
  const pending = bulkConfirm.value;
  bulkConfirm.value = null;
  if (!pending || choice === "cancel") return;
  if (pending.action === "drop") {
    if (choice !== "drop") return;
    const targets = inQueue(pending.ids);
    beginAction(targets);
    chunked("dropMany", pending.ids);
    markInflight(targets.map((i) => i.id));
    return;
  }
  if (choice === "drop") return;
  execute(pending.ids, {
    all: pending.all,
    disable: pending.disable,
    withDrafts: choice === "edited",
  });
}
