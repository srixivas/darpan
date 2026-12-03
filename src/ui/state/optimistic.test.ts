import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PausedItemDto } from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import type { UiToBg } from "../../shared/messages";

const sent: UiToBg[] = [];
vi.mock("./bg-client", () => ({ send: (m: UiToBg) => void sent.push(m) }));

const { INFLIGHT_TIMEOUT_MS, inflight } = await import("./inflight");
const { NO_REPLY, acceptResult, rollbackInflight } = await import("./inflight-actions");
const { drafts, filterText, intercept, results, selectedId } = await import("./intercept-state");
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
    vi.advanceTimersByTime(INFLIGHT_TIMEOUT_MS + 1);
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
