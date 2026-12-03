import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PausedItemDto } from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import { MAX_IDS, MAX_RAW_CHARS, type UiToBg } from "../../shared/messages";

const sent: UiToBg[] = [];
const connected = true;
vi.mock("./bg-client", () => ({
  send: (m: UiToBg): boolean => {
    if (!connected) return false;
    sent.push(m);
    return true;
  },
}));

const { inflight } = await import("./inflight");
const { bulkConfirm, drafts, elsewhereConfirm, intercept, results, wantResponse } =
  await import("./intercept-state");
const actions = await import("./intercept-actions");
const { noteUserSelection } = await import("./action-guard");
const { setDraft } = await import("./intercept-store");

const item = (id: string, over: Partial<PausedItemDto> = {}): PausedItemDto => ({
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

function setQueue(queue: PausedItemDto[]): void {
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
    queue,
  };
}
/** The raw message the background would serve for an item. */
const rawOf = (i: PausedItemDto): string => `GET /${i.id} HTTP/1.1\r\n\r\n`;
const edit = (i: PausedItemDto) =>
  (drafts.value = setDraft(drafts.value, i, `${rawOf(i)}X`, rawOf(i)));

beforeEach(() => {
  inflight.value = new Set();
  noteUserSelection();
  sent.length = 0;
  drafts.value = new Map();
  wantResponse.value = new Set();
  bulkConfirm.value = null;
  elsewhereConfirm.value = null;
  results.value = [];
});

describe("forward", () => {
  it("sends the draft only when edited", () => {
    const a = item("a");
    const b = item("b");
    setQueue([a, b]);
    edit(b);
    actions.forward(a);
    noteUserSelection(); // a deliberate pick of b, not a repeated press
    actions.forward(b);
    expect(sent[0]).toEqual({ type: "intercept.forward", id: "a" });
    expect(sent[1]).toMatchObject({ id: "b", raw: `${rawOf(b)}X` });
  });
  it("reports an oversized draft locally instead of sending", () => {
    const a = item("a");
    setQueue([a]);
    drafts.value = new Map([["a", "x".repeat(MAX_RAW_CHARS + 1)]]);
    actions.forward(a);
    expect(sent).toEqual([]);
    expect(results.value[0]).toMatchObject({ id: "a", ok: false });
  });
  it("adds interceptResponse for a ticked request item", () => {
    const a = item("a");
    setQueue([a]);
    wantResponse.value = new Set(["a"]);
    actions.forward(a);
    expect(sent[0]).toMatchObject({ interceptResponse: true });
  });
});

describe("bulk", () => {
  it("chunks ids to the protocol limit", () => {
    const many = Array.from({ length: MAX_IDS + 1 }, (_, i) => item(`i${i}`));
    setQueue(many);
    actions.forwardMany(many.map((i) => i.id));
    expect(sent.map((m) => (m.type === "intercept.forwardMany" ? m.ids.length : 0))).toEqual([
      MAX_IDS,
      1,
    ]);
    sent.length = 0;
    inflight.value = new Set(); // the background has not dropped them in this test
    actions.dropMany(many.map((i) => i.id));
    expect(sent).toHaveLength(2);
  });
  it("asks before discarding edits and sends nothing yet", () => {
    const a = item("a");
    setQueue([a, item("b")]);
    edit(a);
    actions.forwardMany(["a", "b"]);
    expect(sent).toEqual([]);
    expect(bulkConfirm.value).toMatchObject({ editedCount: 1, all: false });
  });
  it("cancel sends nothing", () => {
    const a = item("a");
    setQueue([a]);
    edit(a);
    actions.forwardMany(["a"]);
    actions.resolveBulk("cancel");
    expect(sent).toEqual([]);
    expect(bulkConfirm.value).toBeNull();
  });
  it("originals forwards everything in bulk without drafts", () => {
    const a = item("a");
    setQueue([a, item("b")]);
    edit(a);
    actions.forwardMany(["a", "b"]);
    actions.resolveBulk("originals");
    expect(sent).toEqual([{ type: "intercept.forwardMany", ids: ["a", "b"] }]);
  });
  it("edited sends edited items one by one, then the rest in bulk", () => {
    const a = item("a");
    setQueue([a, item("b")]);
    edit(a);
    actions.forwardMany(["a", "b"]);
    actions.resolveBulk("edited");
    expect(sent[0]).toMatchObject({ type: "intercept.forward", id: "a", raw: `${rawOf(a)}X` });
    expect(sent[1]).toEqual({ type: "intercept.forwardMany", ids: ["b"] });
  });
  it("forward all sends edited items first, then forwardAll", () => {
    const a = item("a");
    setQueue([a, item("b")]);
    edit(a);
    actions.forwardMany(["a", "b"], true);
    actions.resolveBulk("edited");
    expect(sent.map((m) => m.type)).toEqual([
      "intercept.forward",
      "intercept.forwardMany",
      "intercept.set",
    ]);
  });
  it("forward all with nothing individual still uses forwardAll", () => {
    setQueue([item("a"), item("b")]);
    actions.forwardMany(["a", "b"], true);
    expect(sent).toEqual([{ type: "intercept.forwardAll" }]);
  });
  it("an oversized draft stays paused: no forwardAll and interception stays on", () => {
    const a = item("a");
    setQueue([a, item("b")]);
    drafts.value = new Map([["a", "x".repeat(MAX_RAW_CHARS + 1)]]);
    actions.forwardMany(["a", "b"], true);
    actions.resolveBulk("edited");
    expect(sent).toEqual([{ type: "intercept.forwardMany", ids: ["b"] }]);
    expect(results.value[0]).toMatchObject({ id: "a", ok: false });
  });
  it("ticked response interception survives bulk paths", () => {
    const a = item("a");
    setQueue([a, item("b")]);
    wantResponse.value = new Set(["a"]);
    actions.forwardMany(["a", "b"]);
    expect(sent[0]).toMatchObject({ type: "intercept.forward", id: "a", interceptResponse: true });
    expect(sent[1]).toEqual({ type: "intercept.forwardMany", ids: ["b"] });
    sent.length = 0;
    inflight.value = new Set(); // the queue was not changed by the background in this test
    actions.forwardMany(["a", "b"], true);
    expect(sent.map((m) => m.type)).toEqual([
      "intercept.forward",
      "intercept.forwardMany",
      "intercept.set",
    ]);
  });
});

describe("disableRequests", () => {
  it("turns interception off at once when nothing is edited", () => {
    setQueue([item("a")]);
    actions.disableRequests();
    expect(sent.at(-1)).toEqual({ type: "intercept.set", requests: false });
  });
  it("asks first when edits exist, and turns off after the choice", () => {
    const a = item("a");
    setQueue([a]);
    edit(a);
    actions.disableRequests();
    expect(sent).toEqual([]);
    actions.resolveBulk("edited");
    expect(sent.map((m) => m.type)).toEqual(["intercept.forward", "intercept.set"]);
  });
});

describe("disable with an oversized draft", () => {
  it("keeps interception on so the item stays paused", () => {
    const a = item("a");
    setQueue([a, item("b")]);
    drafts.value = new Map([["a", "x".repeat(MAX_RAW_CHARS + 1)]]);
    actions.disableRequests();
    actions.resolveBulk("edited");
    expect(sent.some((m) => m.type === "intercept.set")).toBe(false);
    expect(sent).toEqual([{ type: "intercept.forwardMany", ids: ["b"] }]);
  });
});

describe("applyIntercept", () => {
  it("prunes drafts and selects the next visible item", async () => {
    const { applyIntercept, selectedId, filterText } = await import("./intercept-state");
    const a = item("a");
    const b = item("b", { method: "POST" });
    const c = item("c");
    filterText.value = "";
    setQueue([a, b, c]);
    selectedId.value = "b";
    edit(b);
    applyIntercept({ state: intercept.value.state, queue: [a, c] });
    expect(selectedId.value).toBe("c");
    expect(drafts.value.size).toBe(0);
  });

  it("moves the selection off an item the new filter hides", async () => {
    const { setFilter, selectedId } = await import("./intercept-state");
    const a = item("a");
    const b = item("b", { method: "POST" });
    setQueue([a, b]);
    selectedId.value = "a";
    setFilter("post");
    expect(selectedId.value).toBe("b");
    setFilter("nothing-matches");
    expect(selectedId.value).toBeNull();
    setFilter("");
    expect(selectedId.value).toBe("a");
  });

  it("keeps pendingResponseMode across stale snapshots until matching mode arrives", async () => {
    const { applyIntercept, effectiveResponseMode, pendingResponseMode } =
      await import("./intercept-state");
    const a = item("a");
    setQueue([a]);
    wantResponse.value = new Set(["a"]);
    pendingResponseMode.value = "all";
    expect(effectiveResponseMode()).toBe("all");

    // Stale background snapshot still reporting "off" must not revert optimistic "all".
    applyIntercept({ state: { ...intercept.value.state, responseMode: "off" }, queue: [a] });
    expect(pendingResponseMode.value).toBe("all");
    expect(effectiveResponseMode()).toBe("all");
    expect(wantResponse.value.has("a")).toBe(true);

    // Matching echo clears pendingResponseMode.
    applyIntercept({
      state: { ...intercept.value.state, responses: true, responseMode: "all" },
      queue: [a],
    });
    expect(pendingResponseMode.value).toBeNull();
    expect(effectiveResponseMode()).toBe("all");

    // Background transition to "off" clears wantResponse.
    applyIntercept({
      state: { ...intercept.value.state, responses: false, responseMode: "off" },
      queue: [a],
    });
    expect(effectiveResponseMode()).toBe("off");
    expect(wantResponse.value.size).toBe(0);
  });
});

describe("items edited in another window", () => {
  it("forward asks first, then sends the original", () => {
    const a = item("a", { hasDraft: true });
    setQueue([a]);
    actions.forward(a);
    expect(sent).toEqual([]);
    expect(elsewhereConfirm.value).toEqual({
      item: a,
      action: "forward",
      interceptResponse: false,
    });
    actions.resolveElsewhere(true);
    expect(sent).toEqual([{ type: "intercept.forward", id: "a" }]);
    expect(elsewhereConfirm.value).toBeNull();
  });

  it("drop asks first; cancelling sends nothing", () => {
    const a = item("a", { hasDraft: true });
    setQueue([a]);
    actions.drop(a);
    expect(elsewhereConfirm.value).toMatchObject({ action: "drop" });
    actions.resolveElsewhere(false);
    expect(sent).toEqual([]);
    actions.drop(a);
    actions.resolveElsewhere(true);
    expect(sent).toEqual([{ type: "intercept.drop", id: "a" }]);
  });

  it("keeps forward + intercept response through the confirm", () => {
    const a = item("a", { hasDraft: true });
    setQueue([a]);
    actions.forward(a, true);
    actions.resolveElsewhere(true);
    expect(sent).toEqual([{ type: "intercept.forward", id: "a", interceptResponse: true }]);
  });

  it("a surface holding its own draft forwards it without asking", () => {
    const a = item("a");
    setQueue([a]);
    edit(a);
    actions.forward(a);
    expect(elsewhereConfirm.value).toBeNull();
    expect(sent[0]).toMatchObject({ id: "a", raw: `${rawOf(a)}X` });
  });

  it("asks when this surface and another surface both hold a draft", () => {
    const a = item("a", { hasDraft: true });
    setQueue([a]);
    edit(a);
    actions.forward(a);
    expect(sent).toEqual([]);
    expect(elsewhereConfirm.value).toMatchObject({ action: "forward" });
  });

  it("does nothing on confirm when the item has left the queue meanwhile", () => {
    const a = item("a", { hasDraft: true });
    setQueue([a]);
    actions.forward(a);
    setQueue([]);
    actions.resolveElsewhere(true);
    expect(sent).toEqual([]);
  });

  it("bulk forward counts edits held elsewhere and asks before sending originals", () => {
    const a = item("a", { hasDraft: true });
    const b = item("b");
    setQueue([a, b]);
    actions.forwardMany(["a", "b"]);
    expect(sent).toEqual([]);
    expect(bulkConfirm.value).toMatchObject({ editedCount: 0, elsewhereCount: 1 });
    actions.resolveBulk("originals");
    expect(sent).toEqual([{ type: "intercept.forwardMany", ids: ["a", "b"] }]);
  });

  it("bulk drop asks before discarding edits held elsewhere", () => {
    const a = item("a", { hasDraft: true });
    const b = item("b");
    setQueue([a, b]);
    actions.dropMany(["a", "b"]);
    expect(sent).toEqual([]);
    expect(bulkConfirm.value).toMatchObject({ action: "drop", elsewhereCount: 1 });
    actions.resolveBulk("drop");
    expect(sent).toEqual([{ type: "intercept.dropMany", ids: ["a", "b"] }]);
  });
});
