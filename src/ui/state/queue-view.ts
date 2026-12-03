import type { PausedItemDto } from "../../shared/dto";
import { computed } from "@preact/signals";
import { inflight } from "./inflight";
import { filterText, intercept } from "./intercept-state";
import { filterQueue } from "./intercept-store";
import { stableArray } from "./stable-array";

/** Rows still waiting for the user: everything not already forwarded or dropped. */
export const liveQueue = computed(() => {
  const queue = intercept.value.queue;
  const waiting = inflight.value;
  return waiting.size === 0 ? queue : queue.filter((i) => !waiting.has(i.id));
});

/** What the queue list shows: the filter applied to the live rows. */
export const shownQueue = computed(() => filterQueue(liveQueue.value, filterText.value));

export const shownIds = computed(() => shownQueue.value.map((i) => i.id));

/** How many rows the popup lists. */
export const POPUP_QUEUE_MAX = 5;

/** Number of rows waiting; a number, so subscribers only wake when it changes. */
export const queueCount = computed(() => liveQueue.value.length);

let popupPrev: readonly PausedItemDto[] = [];
/** The first rows the popup shows; quiet while later rows come and go. */
export const popupRows = computed(
  () => (popupPrev = stableArray(popupPrev, liveQueue.value.slice(0, POPUP_QUEUE_MAX))),
);

/** The popup is sent only the first rows plus the total; hidden rows come off that total. */
export const popupTotal = computed(() => {
  const { queue, total } = intercept.value;
  return (total ?? queue.length) - (queue.length - liveQueue.value.length);
});
