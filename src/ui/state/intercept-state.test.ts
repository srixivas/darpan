import { effect } from "@preact/signals";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  InterceptDeltaDto,
  InterceptSnapshotDto,
  PausedItemDto,
  RequestsPhase,
} from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import {
  applyIntercept,
  applyQueueDelta,
  applyQueueState,
  checkedIds,
  drafts,
  enablePending,
  intercept,
  requestsBusy,
  requestsWanted,
  resetQueueVersion,
  selectedId,
} from "./intercept-state";

const snap = (
  requestsPhase: RequestsPhase,
  seq: number,
  requestsError?: string,
): InterceptSnapshotDto => ({
  state: {
    requests: requestsPhase === "on" || requestsPhase === "disabling",
    requestsPhase,
    seq,
    uncovered: 0,
    ...(requestsError !== undefined && { requestsError }),
    responses: false,
    responseMode: "marked",
    scope: DEFAULT_SCOPE,
    overflow: 0,
  },
  queue: [],
});

describe("request toggle state", () => {
  beforeEach(() => {
    enablePending.value = false;
    applyIntercept(snap("off", 0), true);
  });

  it("ignores an update older than the one shown", () => {
    applyIntercept(snap("on", 5));
    applyIntercept(snap("off", 4));
    expect(intercept.value.state.requestsPhase).toBe("on");
  });

  it("a fresh snapshot restarts the sequence (the worker may have restarted)", () => {
    applyIntercept(snap("on", 50));
    applyIntercept(snap("off", 0), true);
    expect(intercept.value.state.requestsPhase).toBe("off");
  });

  it("keeps showing the click until the background shows it saw it", () => {
    enablePending.value = true;
    applyIntercept(snap("off", 1));
    expect(requestsWanted()).toBe(true);
    expect(requestsBusy()).toBe(true);
    applyIntercept(snap("enabling", 2));
    expect(enablePending.value).toBe(false);
    expect(requestsWanted()).toBe(true);
    expect(requestsBusy()).toBe(true);
    applyIntercept(snap("on", 3));
    expect(requestsBusy()).toBe(false);
  });

  it("a failed enable unticks the box and releases the control", () => {
    enablePending.value = true;
    applyIntercept(snap("off", 2, "no debugger"));
    expect(requestsWanted()).toBe(false);
    expect(requestsBusy()).toBe(false);
  });

  it("shows a disabling box as unticked and busy", () => {
    applyIntercept(snap("disabling", 2));
    expect(requestsWanted()).toBe(false);
    expect(requestsBusy()).toBe(true);
  });
});

const row = (id: string, over: Partial<PausedItemDto> = {}): PausedItemDto => ({
  id,
  stage: "request",
  method: "GET",
  url: `https://example.com/${id}`,
  resourceType: "XHR",
  pausedAt: 0,
  rev: 1,
  redirect: false,
  notes: [],
  setCookies: [],
  streaming: false,
  hasDraft: false,
  ...over,
});

const queueOf = (...rows: PausedItemDto[]): InterceptSnapshotDto => ({
  ...snap("on", 1),
  queue: rows,
});

const delta = (over: Partial<InterceptDeltaDto> = {}): InterceptDeltaDto => ({
  state: snap("on", 1).state,
  upserts: [],
  removed: [],
  draftOn: [],
  draftOff: [],
  ...over,
});

describe("queue deltas", () => {
  beforeEach(() => {
    selectedId.value = null;
    checkedIds.value = new Set();
    drafts.value = new Map();
    applyQueueState(1, queueOf(row("a"), row("b")), true);
  });

  it("adds, replaces and removes rows in order", () => {
    expect(applyQueueDelta(2, delta({ upserts: [row("c")] }))).toBe("applied");
    expect(intercept.value.queue.map((i) => i.id)).toEqual(["a", "b", "c"]);
    applyQueueDelta(3, delta({ upserts: [row("a", { rev: 2, status: 200 })], removed: ["b"] }));
    expect(intercept.value.queue.map((i) => [i.id, i.rev])).toEqual([
      ["a", 2],
      ["c", 1],
    ]);
  });

  it("keeps the identity of rows the delta did not touch", () => {
    const [a, b] = intercept.value.queue;
    applyQueueDelta(2, delta({ upserts: [row("b", { rev: 5 })] }));
    expect(intercept.value.queue[0]).toBe(a);
    expect(intercept.value.queue[1]).not.toBe(b);
  });

  it("an upsert identical to the held row changes nothing", () => {
    const before = intercept.value;
    applyQueueDelta(2, delta({ upserts: [row("a")] }));
    expect(intercept.value).toBe(before);
  });

  it("one message that changes nothing notifies nobody", () => {
    let runs = 0;
    const stop = effect(() => {
      void intercept.value;
      void selectedId.value;
      void checkedIds.value;
      void drafts.value;
      runs++;
    });
    const base = runs;
    applyQueueDelta(2, delta());
    applyQueueDelta(3, delta({ upserts: [row("a")] }));
    expect(runs).toBe(base);
    stop();
  });

  it("one message with several changes is one notification", () => {
    selectedId.value = "a";
    checkedIds.value = new Set(["a"]);
    drafts.value = new Map([["a", "x"]]);
    let runs = 0;
    const stop = effect(() => {
      void intercept.value;
      void selectedId.value;
      void checkedIds.value;
      void drafts.value;
      runs++;
    });
    const base = runs;
    applyQueueDelta(2, delta({ removed: ["a"], upserts: [row("c")] }));
    expect(runs).toBe(base + 1);
    expect(selectedId.value).not.toBe("a");
    expect(checkedIds.value.size).toBe(0);
    expect(drafts.value.size).toBe(0);
    stop();
  });

  it("sets and clears the other-window draft mark of untouched rows", () => {
    applyQueueDelta(2, delta({ draftOn: ["b"] }));
    expect(intercept.value.queue.map((i) => i.hasDraft)).toEqual([false, true]);
    applyQueueDelta(3, delta({ draftOff: ["b"], draftOn: ["gone"] }));
    expect(intercept.value.queue.map((i) => i.hasDraft)).toEqual([false, false]);
  });

  it("moves the selection off a removed row", () => {
    selectedId.value = "a";
    applyQueueDelta(2, delta({ removed: ["a"] }));
    expect(selectedId.value).toBe("b");
  });

  it("a skipped version asks for a resync and applies nothing", () => {
    const before = intercept.value;
    expect(applyQueueDelta(3, delta({ upserts: [row("c")] }))).toBe("gap");
    expect(intercept.value).toBe(before);
  });

  it("a repeated or older version is stale", () => {
    applyQueueDelta(2, delta({ upserts: [row("c")] }));
    expect(applyQueueDelta(2, delta({ removed: ["c"] }))).toBe("stale");
    expect(applyQueueDelta(1, delta({ removed: ["c"] }))).toBe("stale");
    expect(intercept.value.queue.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });

  it("is a gap until a whole queue has arrived", () => {
    resetQueueVersion();
    expect(applyQueueDelta(1, delta())).toBe("gap");
    applyQueueState(7, queueOf(row("z")), true);
    expect(applyQueueDelta(8, delta({ upserts: [row("y")] }))).toBe("applied");
    expect(intercept.value.queue.map((i) => i.id)).toEqual(["z", "y"]);
  });

  it("a whole queue replaces the version, so the next delta continues from it", () => {
    applyQueueState(10, queueOf(row("a")));
    expect(applyQueueDelta(11, delta({ upserts: [row("b")] }))).toBe("applied");
    expect(applyQueueDelta(13, delta())).toBe("gap");
  });

  it("keeps the popup's total when a whole queue carried one", () => {
    applyQueueState(2, { ...queueOf(row("a")), total: 9 });
    expect(intercept.value.total).toBe(9);
  });
});

describe("enable timeout", () => {
  it("frees the box and flags a missing reply when the background stays silent", async () => {
    vi.useFakeTimers();
    try {
      const { beginEnable, enablePending, enableTimedOut, ENABLE_TIMEOUT_MS } =
        await import("./intercept-state");
      beginEnable();
      expect(enablePending.value).toBe(true);
      vi.advanceTimersByTime(ENABLE_TIMEOUT_MS + 1);
      expect(enablePending.value).toBe(false);
      expect(enableTimedOut.value).toBe(true);
      beginEnable();
      expect(enableTimedOut.value).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
