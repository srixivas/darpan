import { describe, expect, it } from "vitest";
import type { PausedItemDto } from "../../shared/dto";
import {
  draftChanges,
  draftText,
  editedElsewhere,
  filterQueue,
  isEdited,
  pruneDrafts,
  pruneSelection,
  rangeIds,
  selectAfterChange,
  setDraft,
  splitByDraft,
  summarizeResults,
  toggleId,
} from "./intercept-store";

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

describe("drafts", () => {
  it("keeps a draft only while it differs from the original", () => {
    const a = item("a");
    const original = "GET /a HTTP/1.1";
    let d = setDraft(new Map(), a, "changed", original);
    expect(draftText(d, a, original)).toBe("changed");
    expect(isEdited(d, a)).toBe(true);
    d = setDraft(d, a, original, original);
    expect(d.size).toBe(0);
    expect(draftText(d, a, original)).toBe(original);
    expect(isEdited(d, a)).toBe(false);
  });
  it("prune keeps the same map when nothing left, so nothing is notified", () => {
    const d = setDraft(new Map(), item("a"), "x", "o");
    expect(pruneDrafts(d, [item("a")])).toBe(d);
    const none: ReadonlyMap<string, string> = new Map();
    expect(pruneDrafts(none, [])).toBe(none);
  });
  it("drops drafts for items that left the queue", () => {
    const d = setDraft(setDraft(new Map(), item("a"), "x", "o"), item("b"), "y", "o");
    expect([...pruneDrafts(d, [item("b")]).keys()]).toEqual(["b"]);
  });
});

describe("filter", () => {
  const q = [item("a"), item("b", { method: "POST", resourceType: "Fetch" })];
  it("matches method, url and type case-insensitively", () => {
    expect(filterQueue(q, "").length).toBe(2);
    expect(filterQueue(q, "post").map((i) => i.id)).toEqual(["b"]);
    expect(filterQueue(q, "EXAMPLE.COM/a").map((i) => i.id)).toEqual(["a"]);
    expect(filterQueue(q, "fetch").map((i) => i.id)).toEqual(["b"]);
    expect(filterQueue(q, "nope")).toEqual([]);
  });
});

describe("multi-select", () => {
  it("toggles ids without mutating", () => {
    const s = new Set(["a"]);
    expect([...toggleId(s, "b")]).toEqual(["a", "b"]);
    expect([...toggleId(s, "a")]).toEqual([]);
    expect(s.size).toBe(1);
  });
  it("selects an inclusive range in either direction", () => {
    const ids = ["a", "b", "c", "d"];
    expect(rangeIds(ids, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeIds(ids, "c", "a")).toEqual(["a", "b", "c"]);
    expect(rangeIds(ids, "x", "a")).toEqual(["a"]);
  });
  it("prunes ids that left the queue", () => {
    expect([...pruneSelection(new Set(["a", "z"]), ["a", "b"])]).toEqual(["a"]);
  });
});

describe("selectAfterChange", () => {
  it("keeps a still-present selection", () => {
    expect(selectAfterChange(["a", "b"], ["a", "b", "c"], "a")).toBe("a");
  });
  it("moves to the next item when the selected one is gone", () => {
    expect(selectAfterChange(["a", "b", "c"], ["a", "c"], "b")).toBe("c");
  });
  it("falls back to the previous item at the end of the queue", () => {
    expect(selectAfterChange(["a", "b", "c"], ["a", "b"], "c")).toBe("b");
  });
  it("selects the first item when nothing is selected, null when empty", () => {
    expect(selectAfterChange([], ["a", "b"], null)).toBe("a");
    expect(selectAfterChange(["a"], [], "a")).toBeNull();
  });
});

describe("splitByDraft", () => {
  it("separates edited targets", () => {
    const a = item("a");
    const b = item("b");
    const d = setDraft(new Map(), a, "x", "o");
    const r = splitByDraft([a, b], d);
    expect(r.edited.map((i) => i.id)).toEqual(["a"]);
    expect(r.plain.map((i) => i.id)).toEqual(["b"]);
  });
});

describe("summarizeResults", () => {
  it("labels warnings and errors and counts successes", () => {
    const labels = new Map([["a", "GET /a"]]);
    const s = summarizeResults(
      [
        { id: "a", ok: true, warnings: ["w"] },
        { id: "b", ok: false, warnings: [], error: "boom" },
      ],
      labels,
    );
    expect(s.okCount).toBe(1);
    expect(s.lines).toEqual([
      { id: "a", label: "GET /a", text: "w", error: false },
      { id: "b", label: "b", text: "boom", error: true },
    ]);
  });
});

describe("editedElsewhere", () => {
  it("uses the per-surface foreign-draft flag even when a local draft also exists", () => {
    const a = item("a", { hasDraft: true });
    expect(editedElsewhere(new Map(), a)).toBe(true);
    expect(editedElsewhere(new Map([["a", "x"]]), a)).toBe(true);
    expect(editedElsewhere(new Map(), item("b"))).toBe(false);
    expect(editedElsewhere(new Map([["b", "x"]]), item("b"))).toBe(false);
  });
});

describe("draftChanges", () => {
  it("lists ids that gained or lost a draft since the last report", () => {
    expect(draftChanges(new Set(["a", "b"]), new Set(["b", "c"]))).toEqual([
      { id: "c", edited: true },
      { id: "a", edited: false },
    ]);
  });
  it("is empty when nothing changed", () => {
    expect(draftChanges(new Set(["a"]), new Set(["a"]))).toEqual([]);
  });
});
