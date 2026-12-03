import { effect } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TAB_REFRESH_DELAY_MS, sameOptions, tabOptions, watchTabs } from "./attach-tabs";

type Listener = (...a: never[]) => void;
const tabs = [{ id: 1, windowId: 1, title: "A", url: "https://example.com/" }];

function stub() {
  const sets = {
    created: new Set<Listener>(),
    removed: new Set<Listener>(),
    replaced: new Set<Listener>(),
    updated: new Set<Listener>(),
  };
  const evt = (s: Set<Listener>) => ({
    addListener: (l: Listener) => s.add(l),
    removeListener: (l: Listener) => s.delete(l),
  });
  const query = vi.fn(() => Promise.resolve(tabs));
  vi.stubGlobal("chrome", {
    tabs: {
      query,
      onCreated: evt(sets.created),
      onRemoved: evt(sets.removed),
      onReplaced: evt(sets.replaced),
      onUpdated: evt(sets.updated),
    },
  });
  vi.stubGlobal("window", new EventTarget());
  const fire = (s: Set<Listener>, ...a: unknown[]) =>
    s.forEach((l) => (l as (...x: unknown[]) => void)(...a));
  return { sets, query, fire };
}

beforeEach(() => {
  vi.useFakeTimers();
  tabOptions.value = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sameOptions", () => {
  it("compares id and label", () => {
    expect(sameOptions([{ id: 1, label: "a" }], [{ id: 1, label: "a" }])).toBe(true);
    expect(sameOptions([{ id: 1, label: "a" }], [{ id: 1, label: "b" }])).toBe(false);
    expect(sameOptions([], [{ id: 1, label: "a" }])).toBe(false);
  });
});

describe("watchTabs", () => {
  it("a burst of onUpdated events re-queries once and does not re-render when unchanged", async () => {
    const s = stub();
    const stop = watchTabs();
    await vi.advanceTimersByTimeAsync(0);
    s.query.mockClear();
    let renders = 0;
    const dispose = effect(() => {
      void tabOptions.value;
      renders++;
    });
    for (let i = 0; i < 20; i++) s.fire(s.sets.updated, 1, { title: `t${i}` });
    s.fire(s.sets.updated, 1, { favIconUrl: "x" });
    await vi.advanceTimersByTimeAsync(TAB_REFRESH_DELAY_MS + 10);
    expect(s.query).toHaveBeenCalledTimes(1);
    expect(renders).toBe(1);
    dispose();
    stop();
  });

  it("ignores updates that change neither url, title nor load status", async () => {
    const s = stub();
    const stop = watchTabs();
    await vi.advanceTimersByTimeAsync(0);
    s.query.mockClear();
    s.fire(s.sets.updated, 1, { audible: true });
    s.fire(s.sets.updated, 1, { status: "loading" });
    await vi.advanceTimersByTimeAsync(TAB_REFRESH_DELAY_MS + 10);
    expect(s.query).not.toHaveBeenCalled();
    stop();
  });

  it("removes every listener on cleanup", () => {
    const s = stub();
    const stop = watchTabs();
    stop();
    for (const set of Object.values(s.sets)) expect(set.size).toBe(0);
  });
});
