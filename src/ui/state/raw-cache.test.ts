import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PausedItemDto } from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import type { UiToBg } from "../../shared/messages";
import { applyQueueState, intercept } from "./intercept-state";
import { acceptRaw, loadedRaw, rawFor, requestRaw, resetRaw } from "./raw-cache";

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
    loadedRaw.value = null;
    resetRaw();
    show(row("a"), row("b"));
  });

  it("asks once per item revision, however often it is shown", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    requestRaw(row("a"), send);
    requestRaw(row("a"), send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: "intercept.getRaw", id: "a" });
    requestRaw(row("a", 2), send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does not ask for what is already loaded at that revision or newer", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    acceptRaw("a", { id: "a", rev: 2, raw: "GET /a" });
    requestRaw(row("a", 2), send);
    requestRaw(row("a", 1), send);
    expect(send).not.toHaveBeenCalled();
    requestRaw(row("a", 3), send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("serves the held text of the same item while a newer revision loads", () => {
    acceptRaw("a", { id: "a", rev: 1, raw: "old" });
    expect(rawFor(row("a", 2))?.raw).toBe("old");
    expect(rawFor(row("b"))).toBeNull();
  });

  it("keeps one text: the next item replaces the last", () => {
    acceptRaw("a", { id: "a", rev: 1, raw: "A" });
    acceptRaw("b", { id: "b", rev: 1, raw: "B" });
    expect(loadedRaw.value?.id).toBe("b");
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
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("asks again after a reconnect", () => {
    const send = vi.fn<(m: UiToBg) => void>();
    requestRaw(row("a"), send);
    resetRaw();
    requestRaw(row("a"), send);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
