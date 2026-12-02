import { describe, expect, it, vi } from "vitest";
import { createPausedQueue } from "./queue";
import type { PausedItem, PausedRecord } from "./types";

const item = (id: string): PausedItem => ({
  id,
  stage: "request",
  fetchRequestId: id,
  target: { tabId: 1 },
  request: { method: "GET", url: "https://example.com/", httpVersion: "HTTP/1.1", headers: [] },
  resourceType: "Fetch",
  pausedAt: 0,
});

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function setup(opts: { cap?: number; slow?: boolean } = {}) {
  const saved: PausedRecord[][] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const gates: Array<() => void> = [];
  const store = {
    load: () => Promise.resolve([]),
    save: vi.fn(async (r: PausedRecord[]) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (opts.slow) await new Promise<void>((res) => gates.push(res));
      saved.push(r);
      inFlight--;
    }),
  };
  const badge = vi.fn();
  const queue = createPausedQueue({
    store,
    badge,
    ready: Promise.resolve(),
    ...(opts.cap !== undefined && { cap: opts.cap }),
  });
  const changes = vi.fn();
  queue.onChange(changes);
  return {
    queue,
    store,
    saved,
    badge,
    changes,
    maxInFlight: () => maxInFlight,
    open: () => gates.splice(0).forEach((g) => g()),
  };
}

describe("paused queue persistence", () => {
  it("coalesces a burst of changes into one write of the latest snapshot", async () => {
    const s = setup();
    for (let i = 0; i < 100; i++) s.queue.add(item(`a${i}`));
    s.queue.remove((i) => i.id === "a0");
    await flush();
    expect(s.store.save).toHaveBeenCalledTimes(1);
    expect(s.saved[0]).toHaveLength(99);
  });

  it("keeps at most one write in flight and then writes the latest snapshot", async () => {
    const s = setup({ slow: true });
    s.queue.add(item("a"));
    await flush();
    expect(s.store.save).toHaveBeenCalledTimes(1);
    // Changes while the write is in flight wait for it, then go out as one write.
    s.queue.add(item("b"));
    s.queue.add(item("c"));
    s.queue.remove((i) => i.id === "a");
    await flush();
    expect(s.store.save).toHaveBeenCalledTimes(1);
    s.open();
    await flush();
    expect(s.store.save).toHaveBeenCalledTimes(2);
    s.open();
    await flush();
    expect(s.maxInFlight()).toBe(1);
    expect(s.saved.map((r) => r.map((x) => x.fetchRequestId))).toEqual([["a"], ["b", "c"]]);
  });

  it("does not let a failed write stop later ones", async () => {
    const s = setup();
    s.store.save.mockRejectedValueOnce(new Error("quota"));
    s.queue.add(item("a"));
    await flush();
    s.queue.add(item("b"));
    await flush();
    expect(s.saved.at(-1)?.map((r) => r.fetchRequestId)).toEqual(["a", "b"]);
  });

  it("reports whether the current snapshot reached the store", async () => {
    const s = setup({ slow: true });
    s.queue.add(item("a"));
    const saved = s.queue.saved();
    await flush();
    let settled = false;
    void saved.then(() => (settled = true));
    await flush();
    expect(settled).toBe(false);
    s.open();
    await expect(saved).resolves.toBe(true);

    s.store.save.mockRejectedValueOnce(new Error("quota"));
    s.queue.add(item("b"));
    s.open();
    await expect(s.queue.saved()).resolves.toBe(false);
  });

  it("writes nothing before the previous lifetime's records are loaded", async () => {
    let loaded!: () => void;
    const ready = new Promise<void>((r) => (loaded = r));
    const save = vi.fn(() => Promise.resolve());
    const queue = createPausedQueue({
      store: { load: async () => [], save },
      badge: vi.fn(),
      ready,
    });
    queue.add(item("a"));
    await flush();
    expect(save).not.toHaveBeenCalled();
    loaded();
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("badges the latest count once per burst", async () => {
    const s = setup();
    s.badge.mockClear();
    for (let i = 0; i < 10; i++) s.queue.add(item(`a${i}`));
    await flush();
    expect(s.badge).toHaveBeenCalledTimes(1);
    expect(s.badge).toHaveBeenLastCalledWith(10);
  });
});

describe("paused queue cap", () => {
  it("defaults to 500", () => {
    const s = setup();
    for (let i = 0; i < 499; i++) s.queue.add(item(`a${i}`));
    expect(s.queue.full()).toBe(false);
    s.queue.add(item("last"));
    expect(s.queue.full()).toBe(true);
  });

  it("counts pauses passed through while full and notifies", () => {
    const s = setup({ cap: 2 });
    s.queue.add(item("a"));
    s.queue.add(item("b"));
    s.changes.mockClear();
    s.queue.overflowed();
    s.queue.overflowed();
    expect(s.queue.overflow()).toBe(2);
    expect(s.changes).toHaveBeenCalledTimes(2);
  });

  it("forgets the overflow once the queue has emptied", () => {
    const s = setup({ cap: 1 });
    s.queue.add(item("a"));
    s.queue.overflowed();
    s.queue.remove(() => false);
    expect(s.queue.overflow()).toBe(1);
    s.queue.remove(() => true);
    expect(s.queue.overflow()).toBe(0);
  });
});

describe("draft marks", () => {
  const A = {};
  const B = {};

  it("marks an item while any owner has a draft for it", () => {
    const s = setup();
    s.queue.add(item("x"));
    s.changes.mockClear();
    s.queue.setDraft("x", A, true);
    expect(s.queue.hasDraft("x", A)).toBe(false);
    s.queue.setDraft("x", B, true);
    expect(s.queue.hasDraft("x")).toBe(true);
    expect(s.queue.hasDraft("x", A)).toBe(true);
    expect(s.queue.hasDraft("x", B)).toBe(true);
    s.queue.setDraft("x", A, false);
    expect(s.queue.hasDraft("x")).toBe(true);
    s.queue.setDraft("x", B, false);
    expect(s.queue.hasDraft("x")).toBe(false);
    expect(s.changes).toHaveBeenCalled();
  });

  it("ignores ids that are not queued and does not persist marks", async () => {
    const s = setup();
    s.queue.setDraft("nope", A, true);
    expect(s.queue.hasDraft("nope")).toBe(false);
    s.queue.add(item("x"));
    await flush();
    const writes = s.store.save.mock.calls.length;
    s.queue.setDraft("x", A, true);
    await flush();
    expect(s.store.save).toHaveBeenCalledTimes(writes);
  });

  it("clears marks when the item leaves the queue", () => {
    const s = setup();
    s.queue.add(item("x"));
    s.queue.setDraft("x", A, true);
    s.queue.remove((i) => i.id === "x");
    s.queue.add(item("x"));
    expect(s.queue.hasDraft("x")).toBe(false);
  });

  it("forgets every mark of an owner that went away", () => {
    const s = setup();
    s.queue.add(item("x"));
    s.queue.add(item("y"));
    s.queue.setDraft("x", A, true);
    s.queue.setDraft("y", A, true);
    s.queue.setDraft("y", B, true);
    s.changes.mockClear();
    s.queue.forgetDrafts(A);
    expect(s.queue.hasDraft("x")).toBe(false);
    expect(s.queue.hasDraft("y")).toBe(true);
    expect(s.changes).toHaveBeenCalledTimes(1);
  });

  it("does not notify when nothing changes", () => {
    const s = setup();
    s.queue.add(item("x"));
    s.changes.mockClear();
    s.queue.setDraft("x", A, false);
    s.queue.forgetDrafts(A);
    expect(s.changes).not.toHaveBeenCalled();
  });
});
