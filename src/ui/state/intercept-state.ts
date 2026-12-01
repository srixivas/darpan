import { signal } from "@preact/signals";
import type { ForwardResultDto, InterceptSnapshotDto, PausedItemDto } from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import { pruneDrafts, pruneSelection, selectAfterChange, type Drafts } from "./intercept-store";

export const intercept = signal<InterceptSnapshotDto>({
  state: { requests: false, responses: false, scope: DEFAULT_SCOPE },
  queue: [],
});
export const selectedId = signal<string | null>(null);
/** Ids ticked for bulk forward/drop. */
export const checkedIds = signal<ReadonlySet<string>>(new Set());
export const drafts = signal<Drafts>(new Map());
export const filterText = signal("");
/** Outcome of the latest forward, shown until the next action. */
export const lastResult = signal<ForwardResultDto | null>(null);

export function applyIntercept(next: InterceptSnapshotDto): void {
  const prevIds = intercept.value.queue.map((i) => i.id);
  const nextIds = next.queue.map((i) => i.id);
  intercept.value = next;
  selectedId.value = selectAfterChange(prevIds, nextIds, selectedId.value);
  checkedIds.value = pruneSelection(checkedIds.value, nextIds);
  drafts.value = pruneDrafts(drafts.value, next.queue);
}

export function selectedItem(): PausedItemDto | undefined {
  const id = selectedId.value;
  return id === null ? undefined : intercept.value.queue.find((i) => i.id === id);
}
