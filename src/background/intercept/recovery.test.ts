import { describe, expect, it, vi } from "vitest";
import { CdpError, type Cdp, type CdpTarget } from "../session/cdp";
import { recoverPaused } from "./recovery";
import type { PausedRecord, PausedStore } from "./types";

function setup(records: PausedRecord[], fail: (requestId: string) => Error | null = () => null) {
  const sent: Array<{ target: CdpTarget; method: string; params: unknown }> = [];
  const cdp = {
    send: vi.fn((target: CdpTarget, method: string, params: { requestId: string }) => {
      sent.push({ target, method, params });
      const err = fail(params.requestId);
      return err ? Promise.reject(err) : Promise.resolve({});
    }),
  } as unknown as Cdp;
  const store: PausedStore = {
    load: vi.fn(() => Promise.resolve(records)),
    save: vi.fn(() => Promise.resolve()),
  };
  return { cdp, store, sent };
}

describe("recoverPaused", () => {
  it("does nothing with an empty store", async () => {
    const s = setup([]);
    expect(await recoverPaused({ cdp: s.cdp, store: s.store, tabId: 1 })).toEqual({
      released: 0,
      failed: [],
    });
    expect(s.sent).toEqual([]);
    expect(s.store.save).not.toHaveBeenCalled();
  });

  it("continues every persisted pause of the restored tab, then clears the store", async () => {
    const s = setup([
      { fetchRequestId: "a", tabId: 1 },
      { fetchRequestId: "b", sessionId: "F", tabId: 1 },
    ]);
    const r = await recoverPaused({ cdp: s.cdp, store: s.store, tabId: 1 });
    expect(s.sent).toEqual([
      { target: { tabId: 1 }, method: "Fetch.continueRequest", params: { requestId: "a" } },
      {
        target: { tabId: 1, sessionId: "F" },
        method: "Fetch.continueRequest",
        params: { requestId: "b" },
      },
    ]);
    expect(r).toEqual({ released: 2, failed: [] });
    expect(s.store.save).toHaveBeenCalledWith([]);
  });

  it("tolerates ids Chrome no longer knows and reports other errors", async () => {
    const s = setup(
      [
        { fetchRequestId: "gone", tabId: 1 },
        { fetchRequestId: "bad", tabId: 1 },
        { fetchRequestId: "ok", tabId: 1 },
      ],
      (id) =>
        id === "gone"
          ? new CdpError("Fetch.continueRequest", "Invalid InterceptionId.", -32602)
          : id === "bad"
            ? new Error("timed out")
            : null,
    );
    const r = await recoverPaused({ cdp: s.cdp, store: s.store, tabId: 1 });
    expect(r).toEqual({ released: 1, failed: [{ fetchRequestId: "bad", error: "timed out" }] });
    expect(s.store.save).toHaveBeenCalledWith([]);
  });

  it("only clears records when no tab session was restored", async () => {
    const s = setup([{ fetchRequestId: "a", tabId: 1 }]);
    expect(await recoverPaused({ cdp: s.cdp, store: s.store, tabId: null })).toEqual({
      released: 0,
      failed: [],
    });
    expect(s.sent).toEqual([]);
    expect(s.store.save).toHaveBeenCalledWith([]);
  });

  it("skips records of another tab", async () => {
    const s = setup([
      { fetchRequestId: "a", tabId: 2 },
      { fetchRequestId: "b", tabId: 1 },
    ]);
    await recoverPaused({ cdp: s.cdp, store: s.store, tabId: 1 });
    expect(s.sent.map((x) => x.params)).toEqual([{ requestId: "b" }]);
  });

  it("still clears the store when loading succeeds but a send throws synchronously", async () => {
    const s = setup([{ fetchRequestId: "a", tabId: 1 }]);
    vi.mocked(s.cdp.send).mockImplementation(() => {
      throw new Error("sync");
    });
    const r = await recoverPaused({ cdp: s.cdp, store: s.store, tabId: 1 });
    expect(r.failed).toEqual([{ fetchRequestId: "a", error: "sync" }]);
    expect(s.store.save).toHaveBeenCalledWith([]);
  });
});
