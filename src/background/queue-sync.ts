import type { InterceptSnapshotDto, PausedItemDto, RawTextDto, Surface } from "../shared/dto";
import type { BgToUi } from "../shared/messages";
import { toLightItemDto, toRawText } from "./dto-map";
import type { InterceptControls } from "./intercept-handlers";
import type { PausedItem } from "./intercept/types";

/** The popup shows this many queue rows; sending more would only cost it parsing time. */
export const POPUP_QUEUE_ROWS = 5;

type View = {
  surface: Surface;
  /** Version of the last queue message sent to this port; the next delta carries `v + 1`. */
  v: number;
  /** False until the port has been sent a whole light queue. */
  synced: boolean;
  /** Ids this port was last told another surface holds a draft of. */
  drafts: Set<string>;
  /** What a popup was last sent, to skip identical messages. */
  signature: string;
};

/**
 * Keeps each UI port's copy of the paused queue current with light rows and small deltas. The
 * raw messages never travel with the queue: a port asks for the one it shows (`rawText`).
 */
export function createQueueSync<P extends object>(
  intercept: Pick<InterceptControls, "getState" | "queue" | "hasDraft">,
) {
  const views = new Map<P, View>();
  // The engine replaces an item object whenever its content changes, so the object is the revision.
  const revs = new WeakMap<PausedItem, number>();
  let nextRev = 1;
  let lastItems = new Map<string, PausedItem>();
  let lastState = "";

  const revOf = (item: PausedItem): number => {
    let rev = revs.get(item);
    if (rev === undefined) {
      rev = nextRev++;
      revs.set(item, rev);
    }
    return rev;
  };

  const viewOf = (port: P): View => {
    let view = views.get(port);
    if (!view) {
      view = { surface: "dashboard", v: 0, synced: false, drafts: new Set(), signature: "" };
      views.set(port, view);
    }
    return view;
  };

  const draftedBy = (port: P, items: readonly PausedItem[]): Set<string> =>
    new Set(items.filter((i) => intercept.hasDraft(i.id, port)).map((i) => i.id));

  /** The whole light queue for one port (the first rows only for the popup). */
  function full(port: P, items: readonly PausedItem[]): InterceptSnapshotDto & { v: number } {
    const view = viewOf(port);
    const drafted = draftedBy(port, items);
    const popup = view.surface === "popup";
    const shown = popup ? items.slice(0, POPUP_QUEUE_ROWS) : items;
    const queue = shown.map((i) => toLightItemDto(i, revOf(i), drafted.has(i.id), popup));
    view.v++;
    view.synced = true;
    view.drafts = drafted;
    const state = structuredClone(intercept.getState());
    const dto: InterceptSnapshotDto & { v: number } = { v: view.v, state, queue };
    if (popup) {
      dto.total = items.length;
      view.signature = signatureOf(state, queue, items.length);
    }
    return dto;
  }

  const signatureOf = (state: unknown, queue: readonly PausedItemDto[], total: number): string =>
    JSON.stringify([state, total, queue.map((i) => [i.id, i.rev, i.hasDraft])]);

  return {
    add(port: P): void {
      viewOf(port);
    },

    setSurface(port: P, surface: Surface): void {
      const view = viewOf(port);
      view.surface = surface;
      view.synced = false;
    },

    forget(port: P): void {
      views.delete(port);
    },

    /** The whole light queue for a port that just connected or asked to resync. */
    snapshot(port: P): InterceptSnapshotDto & { v: number } {
      return full(port, intercept.queue());
    },

    /** Sends every port what changed since the previous flush. */
    flush(post: (port: P, msg: BgToUi) => void): void {
      const items = intercept.queue();
      const stateNow = structuredClone(intercept.getState());
      const stateJson = JSON.stringify(stateNow);
      const stateChanged = stateJson !== lastState;

      const live = new Set<string>();
      const upserts: PausedItem[] = [];
      const added: string[] = [];
      for (const item of items) {
        live.add(item.id);
        const before = lastItems.get(item.id);
        if (before === item) continue;
        upserts.push(item);
        if (before === undefined) added.push(item.id);
      }
      const removed = [...lastItems.keys()].filter((id) => !live.has(id));
      // A client appends what it has not seen to what it kept; any other order needs a full list.
      const expected = [...lastItems.keys()].filter((id) => live.has(id)).concat(added);
      const orderKept = expected.every((id, i) => items[i]?.id === id);
      lastItems = new Map(items.map((i) => [i.id, i]));
      lastState = stateJson;

      const light = new Map(upserts.map((i) => [i.id, toLightItemDto(i, revOf(i))]));
      const upsertIds = new Set(light.keys());
      for (const [port, view] of views) {
        if (view.surface === "popup") {
          const shown = items.slice(0, POPUP_QUEUE_ROWS);
          const drafted = draftedBy(port, shown);
          const queue = shown.map((i) => toLightItemDto(i, revOf(i), drafted.has(i.id), true));
          const signature = signatureOf(stateNow, queue, items.length);
          if (view.synced && signature === view.signature) continue;
          post(port, { type: "intercept.state", ...full(port, items) });
          continue;
        }
        if (!view.synced || !orderKept) {
          post(port, { type: "intercept.state", ...full(port, items) });
          continue;
        }
        const drafted = draftedBy(port, items);
        const draftOn = [...drafted].filter((id) => !view.drafts.has(id) && !upsertIds.has(id));
        const draftOff = [...view.drafts].filter(
          (id) => !drafted.has(id) && live.has(id) && !upsertIds.has(id),
        );
        if (!stateChanged && upserts.length === 0 && removed.length === 0) {
          if (draftOn.length === 0 && draftOff.length === 0) continue;
        }
        view.drafts = drafted;
        view.v++;
        post(port, {
          type: "intercept.delta",
          v: view.v,
          state: stateNow,
          upserts: [...light.values()].map((u) =>
            drafted.has(u.id) ? { ...u, hasDraft: true } : u,
          ),
          removed,
          draftOn,
          draftOff,
        });
      }
    },

    /** The raw message of a paused item, or null once it is gone. */
    rawText(id: string): RawTextDto | null {
      const item = intercept.queue().find((i) => i.id === id);
      return item ? toRawText(item, revOf(item)) : null;
    },
  };
}
