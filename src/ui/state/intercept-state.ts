import { signal } from "@preact/signals";
import type {
  ForwardResultDto,
  InterceptSnapshotDto,
  InterceptStateDto,
  PausedItemDto,
  ResponseMode,
} from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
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

export const intercept = signal<InterceptSnapshotDto>({
  state: {
    requests: false,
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

export function applyIntercept(next: InterceptSnapshotDto): void {
  // Only items the filter shows can become the selection.
  const visible = (q: PausedItemDto[]) => filterQueue(q, filterText.value).map((i) => i.id);
  const prevIds = visible(intercept.value.queue);
  const nextIds = next.queue.map((i) => i.id);
  intercept.value = next;
  if (pendingResponseMode.value === next.state.responseMode) {
    pendingResponseMode.value = null;
  }
  const chosen = selectAfterChange(prevIds, visible(next.queue), selectedId.value);
  if (chosen !== selectedId.value) autoSelectedAt.value = Date.now();
  selectedId.value = chosen;
  checkedIds.value = pruneSelection(checkedIds.value, nextIds);
  wantResponse.value =
    next.state.responseMode === "off" && pendingResponseMode.value === null
      ? new Set()
      : pruneSelection(wantResponse.value, nextIds);
  drafts.value = pruneDrafts(drafts.value, next.queue);
}

export function selectedItem(): PausedItemDto | undefined {
  const id = selectedId.value;
  return id === null ? undefined : intercept.value.queue.find((i) => i.id === id);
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
