import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PausedItemDto } from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import type { UiToBg } from "../../shared/messages";

const sent: UiToBg[] = [];
let connected = true;
vi.mock("./bg-client", () => ({
  send: (m: UiToBg): boolean => {
    if (!connected) return false;
    sent.push(m);
    return true;
  },
}));

const { INFLIGHT_TIMEOUT_MS, RESYNC_GRACE_MS, inflight } = await import("./inflight");
const { NO_REPLY, acceptResult, onInflightTimeout, rollbackInflight } =
  await import("./inflight-actions");
const { applyIntercept, drafts, filterText, intercept, results, selectedId, selectedItem } =
  await import("./intercept-state");
const { shownIds } = await import("./queue-view");
const actions = await import("./intercept-actions");
const { noteUserSelection } = await import("./action-guard");

const item = (id: string): PausedItemDto => ({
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
});

function setQueue(ids: string[]): void {
  intercept.value = {
    state: {
      requests: true,
      requestsPhase: "on",
      seq: 0,
      uncovered: 0,
      responses: false,
      responseMode: "off",
      scope: DEFAULT_SCOPE,
      overflow: 0,
    },
    queue: ids.map(item),
  };
}

beforeEach(() => {
  connected = true;
  vi.useFakeTimers();
  noteUserSelection();
  sent.length = 0;
  drafts.value = new Map();
  results.value = [];
  inflight.value = new Set();
  filterText.value = "";
  setQueue(["a", "b", "c"]);
  selectedId.value = "b";
});
afterEach(() => vi.useRealTimers());

describe("optimistic forward and drop", () => {
  it("hides the row and moves the selection at once, before any reply", () => {
    actions.forward(item("b"));
    expect(shownIds.value).toEqual(["a", "c"]);
    expect(selectedId.value).toBe("c");
    expect(sent).toEqual([{ type: "intercept.forward", id: "b" }]);
  });

  it("a double-click forwards exactly one item, not the next one", () => {
    const first = item("b");
    actions.forward(first);
    // The second click lands on the panel now showing the next item.
    actions.forward(item("c"));
    expect(sent).toEqual([{ type: "intercept.forward", id: "b" }]);
    expect(shownIds.value).toEqual(["a", "c"]);
  });

  it("a double Drop drops exactly one item", () => {
    actions.drop(item("b"));
    actions.drop(item("c"));
    expect(sent).toEqual([{ type: "intercept.drop", id: "b" }]);
  });

  it("acts on the next item at once after a deliberate selection", () => {
    actions.forward(item("b"));
    noteUserSelection();
    actions.forward(item("c"));
    expect(sent.map((m) => (m.type === "intercept.forward" ? m.id : ""))).toEqual(["b", "c"]);
  });

  it("allows the next action once the double-press window has passed", () => {
    actions.forward(item("b"));
    vi.advanceTimersByTime(301);
    actions.forward(item("c"));
    expect(sent).toHaveLength(2);
  });

  it("hides every id of a bulk drop", () => {
    actions.dropMany(["a", "b"]);
    expect(shownIds.value).toEqual(["c"]);
    expect(selectedId.value).toBe("c");
  });

  it("does not hide an item the protocol would reject", () => {
    drafts.value = new Map([["b", "x".repeat(11 * 1024 * 1024)]]);
    actions.forward(item("b"));
    expect(shownIds.value).toEqual(["a", "b", "c"]);
  });

  it("brings the row back with the reason when the background refuses", () => {
    actions.drop(item("b"));
    acceptResult({ id: "b", ok: false, warnings: [], error: "already released" });
    expect(shownIds.value).toEqual(["a", "b", "c"]);
    expect(results.value.at(-1)).toMatchObject({ id: "b", ok: false, error: "already released" });
  });

  it("keeps the row hidden after a success until the queue drops it", () => {
    actions.forward(item("b"));
    acceptResult({ id: "b", ok: true, warnings: [] });
    expect(shownIds.value).toEqual(["a", "c"]);
  });

  it("rolls every waiting row back on a background error", () => {
    actions.forwardMany(["a", "c"]);
    rollbackInflight("Boom");
    expect(shownIds.value).toEqual(["a", "b", "c"]);
    expect(results.value.filter((r) => !r.ok).map((r) => r.error)).toEqual(["Boom", "Boom"]);
  });

  it("rolls back with a no-reply message when nothing answers in time", () => {
    actions.forward(item("a"));
    vi.advanceTimersByTime(INFLIGHT_TIMEOUT_MS + RESYNC_GRACE_MS + 1);
    expect(shownIds.value).toEqual(["a", "b", "c"]);
    expect(results.value.at(-1)).toMatchObject({ id: "a", ok: false, error: NO_REPLY });
  });

  it("does not roll back a row the queue already confirmed gone", () => {
    actions.forward(item("a"));
    setQueue(["b", "c"]);
    inflight.value = new Set();
    vi.advanceTimersByTime(INFLIGHT_TIMEOUT_MS + 1);
    expect(results.value.filter((r) => !r.ok)).toEqual([]);
  });
});

describe("dead connection", () => {
  it("keeps the row, the selection and the guard free when nothing could be sent", () => {
    connected = false;
    actions.forward(item("b"));
    expect(shownIds.value).toEqual(["a", "b", "c"]);
    expect(selectedId.value).toBe("b");
    expect(results.value.at(-1)).toMatchObject({ ok: false, error: actions.NOT_CONNECTED });
    connected = true;
    actions.forward(item("b")); // not blocked as a repeat: the first never happened
    expect(sent).toEqual([{ type: "intercept.forward", id: "b" }]);
  });

  it("keeps rows for a drop and a bulk drop that could not be sent", () => {
    connected = false;
    actions.drop(item("b"));
    actions.dropMany(["a", "c"]);
    expect(shownIds.value).toEqual(["a", "b", "c"]);
  });
});

describe("rollback scope", () => {
  it("puts back only the named rows, not every waiting one", () => {
    actions.forwardMany(["a", "c"]);
    rollbackInflight("Boom", ["a"]);
    expect(shownIds.value).toEqual(["a", "b"]);
  });

  it("does not roll back a confirmed forward when its timer would have fired", () => {
    actions.forward(item("b"));
    acceptResult({ id: "b", ok: true, warnings: [] });
    vi.advanceTimersByTime(INFLIGHT_TIMEOUT_MS + RESYNC_GRACE_MS + 1);
    expect(results.value.filter((r) => !r.ok)).toEqual([]);
  });

  it("treats the item leaving the queue as confirmation, even after a slow forward", () => {
    actions.forward(item("b"));
    vi.advanceTimersByTime(INFLIGHT_TIMEOUT_MS - 1_000);
    applyIntercept({ state: intercept.value.state, queue: [item("a"), item("c")] });
    vi.advanceTimersByTime(5_000 + RESYNC_GRACE_MS);
    expect(results.value.filter((r) => !r.ok)).toEqual([]);
  });

  it("asks the background for its queue before giving up on a silent row", () => {
    const resync = vi.fn();
    onInflightTimeout(resync);
    actions.forward(item("b"));
    vi.advanceTimersByTime(INFLIGHT_TIMEOUT_MS + 1);
    expect(resync).toHaveBeenCalledOnce();
    expect(shownIds.value).toEqual(["a", "c"]);
  });
});

describe("hidden rows are never targeted", () => {
  it("does not select a hidden row when the selected one leaves the queue", () => {
    setQueue(["a", "b", "c"]);
    selectedId.value = "b";
    actions.dropMany(["c"]);
    // b is released elsewhere; c is still in the raw queue but hidden.
    applyIntercept({ state: intercept.value.state, queue: [item("a"), item("c")] });
    expect(selectedId.value).toBe("a");
    expect(selectedItem()?.id).toBe("a");
  });

  it("selectedItem ignores a hidden row", () => {
    selectedId.value = "b";
    inflight.value = new Set(["b"]);
    expect(selectedItem()).toBeUndefined();
  });

  it("a bulk drop sends only the visible ids", () => {
    actions.forward(item("a"));
    vi.advanceTimersByTime(301);
    actions.dropMany(["a", "b"]);
    expect(sent.at(-1)).toEqual({ type: "intercept.dropMany", ids: ["b"] });
  });
});
