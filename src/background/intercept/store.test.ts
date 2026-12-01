import { afterEach, expect, it, vi } from "vitest";
import { chromePausedStore } from "./store";

afterEach(() => vi.unstubAllGlobals());

it("persists records under darpan.paused, drops malformed ones and removes when empty", async () => {
  const session = {
    get: vi.fn().mockResolvedValue({
      "darpan.paused": [
        { fetchRequestId: "a", tabId: 1 },
        { fetchRequestId: "b", sessionId: "F", tabId: 1 },
        { fetchRequestId: 3, tabId: 1 },
        null,
      ],
    }),
    set: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal("chrome", { storage: { session } });
  const store = chromePausedStore();
  expect(await store.load()).toEqual([
    { fetchRequestId: "a", tabId: 1 },
    { fetchRequestId: "b", sessionId: "F", tabId: 1 },
  ]);
  await store.save([{ fetchRequestId: "c", tabId: 2 }]);
  expect(session.set).toHaveBeenCalledWith({
    "darpan.paused": [{ fetchRequestId: "c", tabId: 2 }],
  });
  await store.save([]);
  expect(session.remove).toHaveBeenCalledWith("darpan.paused");
});

it("loads an empty list when nothing is stored", async () => {
  vi.stubGlobal("chrome", { storage: { session: { get: vi.fn().mockResolvedValue({}) } } });
  expect(await chromePausedStore().load()).toEqual([]);
});
