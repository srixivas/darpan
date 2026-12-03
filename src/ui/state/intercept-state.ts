import { batch, signal } from "@preact/signals";
import type {
  ForwardResultDto,
  InterceptDeltaDto,
  InterceptSnapshotDto,
  InterceptStateDto,
  PausedItemDto,
  ResponseMode,
} from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import { clearInflightTimers, inflight, removeInflight } from "./inflight";
import {
  filterQueue,
  pruneDrafts,
  pruneSelection,
  selectAfterChange,
  type Drafts,
} from "./intercept-store";

export type { ResponseMode };
/** Optimistic response mode between a UI click and the matching background state echo. */
export const pendingResponseMode = signal<ResponseMode | null>(null);

export function effectiveResponseMode(
  state: Pick<InterceptStateDto, "responseMode"> = intercept.value.state,
): ResponseMode {
  return pendingResponseMode.value ?? state.responseMode;
}

/**
 * The user ticked "Intercept requests" and the background has not answered yet. A snapshot taken
 * before the click can still arrive; it must not untick the box, so the box shows the click until
 * a snapshot proves the background saw it (enabling/on, or a failed enable).
 */
export const enablePending = signal(false);

/** The background did not answer an enable in time; the box is usable again. */
export const enableTimedOut = signal(false);
export const ENABLE_TIMEOUT_MS = 10_000;
let enableAttempt = 0;

/** The user ticked the box: wait for the background, but never longer than the timeout. */
export function beginEnable(): void {
  const attempt = ++enableAttempt;
  batch(() => {
    enablePending.value = true;
    enableTimedOut.value = false;
  });
  setTimeout(() => {
    if (attempt !== enableAttempt || !enablePending.value) return;
    batch(() => {
      enablePending.value = false;
      enableTimedOut.value = true;
    });
  }, ENABLE_TIMEOUT_MS);
}

/** The box shows what the user wants, not what the wire has reached: transitions are pending. */
export function requestsWanted(state: InterceptStateDto = intercept.value.state): boolean {
  return enablePending.value || state.requestsPhase === "on" || state.requestsPhase === "enabling";
}

/** A change is under way; further clicks wait for it. */
export function requestsBusy(state: InterceptStateDto = intercept.value.state): boolean {
  return (
    enablePending.value || state.requestsPhase === "enabling" || state.requestsPhase === "disabling"
  );
}

export const intercept = signal<InterceptSnapshotDto>({
  state: {
    requests: false,
    requestsPhase: "off",
    seq: 0,
    uncovered: 0,
    responses: false,
    responseMode: "marked",
    scope: DEFAULT_SCOPE,
    overflow: 0,
  },
  queue: [],
});
export const selectedId = signal<string | null>(null);
/** Ids ticked for bulk forward/drop. */
export const checkedIds = signal<ReadonlySet<string>>(new Set());
export const drafts = signal<Drafts>(new Map());
export const filterText = signal("");
/** Outcome of the latest forward, shown until the next action. */
export const results = signal<ForwardResultDto[]>([]);
/** "METHOD url" by id, captured when an action starts: the item is gone by the time its result arrives. */
export const resultLabels = signal<ReadonlyMap<string, string>>(new Map());
/** Request items the user wants the response of intercepted when they are forwarded. */
export const wantResponse = signal<ReadonlySet<string>>(new Set());
/** Unsent edits affected by a bulk forward or drop, waiting for the user's choice. */
export type BulkConfirm = {
  action: "forward" | "drop";
  ids: string[];
  all: boolean;
  /** Also turn request interception off once these are sent. */
  disable: boolean;
  editedCount: number;
  /** Items whose unsent edit is held by another Darpan window; they go out as originals. */
  elsewhereCount: number;
};
export const bulkConfirm = signal<BulkConfirm | null>(null);
/** A forward or drop of an item edited in another window, waiting for the user's go-ahead. */
export type ElsewhereConfirm = {
  item: PausedItemDto;
  action: "forward" | "drop";
  interceptResponse: boolean;
};
export const elsewhereConfirm = signal<ElsewhereConfirm | null>(null);
/** When the selection last changed because the queue did, not the user. */
export const autoSelectedAt = signal(0);

const sameItem = (a: PausedItemDto, b: PausedItemDto): boolean =>
  a.rev === b.rev &&
  a.hasDraft === b.hasDraft &&
  a.stage === b.stage &&
  a.status === b.status &&
  a.bodyUnavailable === b.bodyUnavailable;

/** `next` with every row the same as in `prev` replaced by the old object (and the old array if all are). */
function reuseItems(prev: PausedItemDto[], next: PausedItemDto[]): PausedItemDto[] {
  const before = new Map(prev.map((i) => [i.id, i]));
  const out = next.map((n) => {
    const old = before.get(n.id);
    return old && sameItem(old, n) ? old : n;
  });
  return out.length === prev.length && out.every((o, i) => o === prev[i]) ? prev : out;
}

const sameState = (a: InterceptStateDto, b: InterceptStateDto): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Shows a new queue and keeps everything derived from it (selection, ticks, drafts) consistent in
 * one batch. Rows that did not change keep their identity, and a message that changed nothing
 * writes no signal at all.
 */
function settle(next: InterceptSnapshotDto, fresh: boolean): void {
  const prev = intercept.value;
  const queue = reuseItems(prev.queue, next.queue);
  const queueChanged = queue !== prev.queue;
  const state = sameState(prev.state, next.state) ? prev.state : next.state;
  batch(() => {
    if (fresh && inflight.value.size > 0) {
      // A new connection shows the queue as it really is; what was sent before it may be lost.
      clearInflightTimers(inflight.value);
      inflight.value = new Set();
    }
    const { requestsPhase: phase, requestsError: error } = next.state;
    if (enablePending.value && (fresh || phase !== "off" || error !== undefined)) {
      enablePending.value = false;
    }
    if (phase !== "off" && enableTimedOut.value) enableTimedOut.value = false;
    if (state !== prev.state || queueChanged || next.total !== prev.total) {
      intercept.value = {
        state,
        queue,
        ...(next.total !== undefined && { total: next.total }),
      };
    }
    if (pendingResponseMode.value === next.state.responseMode) {
      pendingResponseMode.value = null;
    }
    if (queueChanged || fresh) {
      // Only items the filter shows can become the selection.
      // Rows already forwarded or dropped are hidden from the user, so they can never be picked.
      const hidden = inflight.value;
      const visible = (q: PausedItemDto[]) =>
        filterQueue(q, filterText.value)
          .filter((i) => !hidden.has(i.id))
          .map((i) => i.id);
      const nextIds = queue.map((i) => i.id);
      const chosen = selectAfterChange(visible(prev.queue), visible(queue), selectedId.value);
      if (chosen !== selectedId.value) {
        autoSelectedAt.value = Date.now();
        selectedId.value = chosen;
      }
      checkedIds.value = pruneSelection(checkedIds.value, nextIds);
      drafts.value = pruneDrafts(drafts.value, queue);
      wantResponse.value = pruneWanted(nextIds);
      // Confirmed by the queue itself: whatever left it is no longer waiting for an answer.
      const waiting = inflight.value;
      if (waiting.size > 0) {
        const live = new Set(nextIds);
        const gone = [...waiting].filter((id) => !live.has(id));
        clearInflightTimers(gone);
        inflight.value = removeInflight(waiting, gone);
      }
    } else {
      wantResponse.value = pruneWanted(queue.map((i) => i.id));
    }
  });
}

/** Response-interception marks follow the queue, and all go when response interception is off. */
function pruneWanted(queueIds: readonly string[]): ReadonlySet<string> {
  const off = intercept.value.state.responseMode === "off" && pendingResponseMode.value === null;
  if (off) return wantResponse.value.size === 0 ? wantResponse.value : new Set();
  return pruneSelection(wantResponse.value, queueIds);
}

/**
 * `fresh` marks a full snapshot (connect or reconnect), which restarts the sequence: the worker
 * may have restarted and count from zero again. A later update older than what is shown is stale.
 */
export function applyIntercept(next: InterceptSnapshotDto, fresh = false): void {
  if (!fresh && next.state.seq < intercept.value.state.seq) return;
  settle(next, fresh);
}

/** The version of the queue this window shows; null until a whole queue has arrived. */
let queueVersion: number | null = null;

/** Forgets the version: the next queue message must be a whole queue (a new connection). */
export function resetQueueVersion(): void {
  queueVersion = null;
}

/** A whole light queue at version `v` (snapshot, resync, or a change deltas cannot express). */
export function applyQueueState(v: number, next: InterceptSnapshotDto, fresh = false): void {
  queueVersion = v;
  applyIntercept(next, fresh);
}

/**
 * Applies the delta for version `v`. "gap" means a version was missed (or none was received
 * yet): the caller must ask for a resync, and later deltas are ignored until the queue arrives.
 */
export function applyQueueDelta(v: number, delta: InterceptDeltaDto): "applied" | "stale" | "gap" {
  if (queueVersion === null || v > queueVersion + 1) return "gap";
  if (v <= queueVersion) return "stale";
  queueVersion = v;
  const prev = intercept.value;
  const rows = new Map(prev.queue.map((i) => [i.id, i]));
  for (const id of delta.removed) rows.delete(id);
  for (const u of delta.upserts) rows.set(u.id, u);
  for (const [ids, hasDraft] of [
    [delta.draftOn, true],
    [delta.draftOff, false],
  ] as const) {
    for (const id of ids) {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, hasDraft });
    }
  }
  const total = prev.total === undefined ? {} : { total: prev.total };
  settle({ state: delta.state, queue: [...rows.values()], ...total }, false);
  return "applied";
}

export function selectedItem(): PausedItemDto | undefined {
  const id = selectedId.value;
  if (id === null || inflight.value.has(id)) return undefined;
  return intercept.value.queue.find((i) => i.id === id);
}

/** Changes the filter and moves the selection off anything it now hides. */
export function setFilter(text: string): void {
  filterText.value = text;
  const queue = intercept.value.queue;
  const shown = filterQueue(queue, text).map((i) => i.id);
  const chosen = selectAfterChange(
    queue.map((i) => i.id),
    shown,
    selectedId.value,
  );
  if (chosen !== selectedId.value) selectedId.value = chosen;
}

/** The keyboard shortcut list is open; actions are suppressed while it is. */
export const sheetOpen = signal(false);
