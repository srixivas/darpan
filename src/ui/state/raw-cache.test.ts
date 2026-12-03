import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PausedItemDto } from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import type { UiToBg } from "../../shared/messages";
import { applyQueueState, intercept, selectedId } from "./intercept-state";
import {
  acceptRaw,
  fetchRaw,
  forgetRequest,
  loadedRaw,
  rawFor,
  RAW_DEBOUNCE_MS,
  requestRaw,
  resetRaw,
} from "./raw-cache";

const row = (id: string, rev = 1): PausedItemDto => ({
  id,
  stage: "request",
  method: "GET",
  url: `https://example.com/${id}`,
  resourceType: "XHR",
  pausedAt: 0,
  rev,
  redirect: false,
  notes: [],
  setCookies: [],
  streaming: false,
  hasDraft: false,
});

const state = {
  requests: true,
  requestsPhase: "on" as const,
  seq: 1,
  uncovered: 0,
  responses: false,
  responseMode: "off" as const,
  scope: DEFAULT_SCOPE,
  overflow: 0,
};

const show = (...rows: PausedItemDto[]): void => applyQueueState(1, { state, queue: rows }, true);

describe("raw cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    loadedRaw.value = null;
    resetRaw();
    show(row("a"), row("b"));
    selectedId.value = "a";
  });
  afterEach(() => vi.useRealTimers());

  const settle = () => vi.advanceTimersByTime(RAW_DEBOUNCE_MS);

  it("asks once per item revision, after the selection settled", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    requestRaw(row("a"), send);
    expect(send).not.toHaveBeenCalled();
    settle();
    requestRaw(row("a"), send);
    settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: "intercept.getRaw", id: "a" });
    requestRaw(row("a", 2), send);
    settle();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("an earlier request's cleanup does not cancel a later request", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    const cancelA = requestRaw(row("a"), send);
    selectedId.value = "b";
    requestRaw(row("b"), send);
    cancelA();
    settle();
    expect(send).toHaveBeenCalledWith({ type: "intercept.getRaw", id: "b" });
  });

  it("twenty rapid selections send at most one request", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    for (let i = 0; i < 20; i++) {
      selectedId.value = i % 2 === 0 ? "a" : "b";
      requestRaw(row(selectedId.value), send);
      vi.advanceTimersByTime(10);
    }
    settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: "intercept.getRaw", id: "b" });
  });

  it("a cancelled request is never sent", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    requestRaw(row("a"), send)();
    settle();
    expect(send).not.toHaveBeenCalled();
  });

  it("does not ask for what is already loaded at that revision or newer", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    acceptRaw("a", { id: "a", rev: 2, raw: "GET /a" });
    requestRaw(row("a", 2), send);
    requestRaw(row("a", 1), send);
    settle();
    expect(send).not.toHaveBeenCalled();
    requestRaw(row("a", 3), send);
    settle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("serves the held text of the same item while a newer revision loads", () => {
    acceptRaw("a", { id: "a", rev: 1, raw: "old" });
    expect(rawFor(row("a", 2))?.raw).toBe("old");
    expect(rawFor(row("b"))).toBeNull();
  });

  it("drops a reply for an item that is no longer selected", () => {
    acceptRaw("b", { id: "b", rev: 1, raw: "B" });
    expect(loadedRaw.value).toBeNull();
  });

  it("ignores a reply for an item removed while it was loading", () => {
    applyQueueState(2, { state, queue: [row("b")] });
    acceptRaw("a", { id: "a", rev: 1, raw: "late" });
    expect(loadedRaw.value).toBeNull();
    expect(intercept.value.queue.map((i) => i.id)).toEqual(["b"]);
  });

  it("a reply saying the item is gone drops its held text and allows asking again", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    acceptRaw("a", { id: "a", rev: 1, raw: "A" });
    acceptRaw("a", null);
    expect(loadedRaw.value).toBeNull();
    requestRaw(row("a"), send);
    settle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a reset forgets the held text, so a restarted worker's revisions cannot collide", () => {
    acceptRaw("a", { id: "a", rev: 40, raw: "old" });
    resetRaw();
    expect(loadedRaw.value).toBeNull();
    const send = vi.fn<(m: UiToBg) => void>();
    requestRaw(row("a", 1), send);
    settle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("asks again after an error reply", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    requestRaw(row("a"), send);
    settle();
    forgetRequest();
    requestRaw(row("a"), send);
    settle();
    expect(send).toHaveBeenCalledTimes(2);
  });

  describe("fetchRaw (shortcuts on items nobody has opened)", () => {
    it("asks at once and resolves with the reply", async () => {
      const send = vi.fn<(m: UiToBg) => void>();
      const p = fetchRaw(row("a"), send);
      expect(send).toHaveBeenCalledTimes(1);
      acceptRaw("a", { id: "a", rev: 1, raw: "GET /a HTTP/1.1" });
      await expect(p).resolves.toMatchObject({ raw: "GET /a HTTP/1.1" });
    });

    it("resolves from the held text without asking", async () => {
      const send = vi.fn<(m: UiToBg) => void>();
      acceptRaw("a", { id: "a", rev: 1, raw: "held" });
      await expect(fetchRaw(row("a"), send)).resolves.toMatchObject({ raw: "held" });
      expect(send).not.toHaveBeenCalled();
    });

    it("resolves null when the item is gone or the connection reset", async () => {
      const send = vi.fn<(m: UiToBg) => void>();
      const gone = fetchRaw(row("a"), send);
      acceptRaw("a", null);
      await expect(gone).resolves.toBeNull();
      const lost = fetchRaw(row("a"), send);
      resetRaw();
      await expect(lost).resolves.toBeNull();
    });
  });
});
