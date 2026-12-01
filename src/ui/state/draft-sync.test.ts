import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { UiToBg } from "../../shared/messages";

const sent: UiToBg[] = [];
const online = signal(true);
vi.mock("./bg-client", () => ({ send: (m: UiToBg) => void sent.push(m), online }));

const { drafts } = await import("./intercept-state");
const { startDraftSync, DRAFT_SYNC_MS } = await import("./draft-sync");

let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  online.value = true;
  drafts.value = new Map();
  stop = startDraftSync();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("draft sync", () => {
  it("reports a new draft once typing settles, not per keystroke", () => {
    drafts.value = new Map([["a", "x"]]);
    drafts.value = new Map([["a", "xy"]]);
    vi.advanceTimersByTime(DRAFT_SYNC_MS - 1);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual([{ type: "intercept.draft", id: "a", edited: true }]);
    drafts.value = new Map([["a", "xyz"]]);
    vi.advanceTimersByTime(DRAFT_SYNC_MS);
    expect(sent).toHaveLength(1);
  });

  it("reports a draft that went away", () => {
    drafts.value = new Map([["a", "x"]]);
    vi.advanceTimersByTime(DRAFT_SYNC_MS);
    drafts.value = new Map();
    vi.advanceTimersByTime(DRAFT_SYNC_MS);
    expect(sent.at(-1)).toEqual({ type: "intercept.draft", id: "a", edited: false });
  });

  it("re-reports every draft after a reconnect (the background forgot them)", () => {
    drafts.value = new Map([["a", "x"]]);
    vi.advanceTimersByTime(DRAFT_SYNC_MS);
    online.value = false;
    online.value = true;
    vi.advanceTimersByTime(DRAFT_SYNC_MS);
    expect(sent).toEqual([
      { type: "intercept.draft", id: "a", edited: true },
      { type: "intercept.draft", id: "a", edited: true },
    ]);
  });

  it("sends nothing while offline", () => {
    online.value = false;
    drafts.value = new Map([["a", "x"]]);
    vi.advanceTimersByTime(DRAFT_SYNC_MS);
    expect(sent).toEqual([]);
  });
});
