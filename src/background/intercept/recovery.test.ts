import { describe, expect, it, vi } from "vitest";
import { CdpError, type Cdp, type CdpTarget } from "../session/cdp";
import { releasePersisted } from "./recovery";
import type { PausedRecord } from "./types";

function setup(fail: (method: string, requestId?: string) => Error | null = () => null) {
  const sent: Array<{ target: CdpTarget; method: string; params?: unknown }> = [];
  const cdp = {
    send: vi.fn((target: CdpTarget, method: string, params?: { requestId: string }) => {
      sent.push(params ? { target, method, params } : { target, method });
      const err = fail(method, params?.requestId);
      return err ? Promise.reject(err) : Promise.resolve({});
    }),
  } as unknown as Cdp;
  return { cdp, sent };
}

const run = (cdp: Cdp, records: PausedRecord[], tabId = 1) =>
  releasePersisted({ cdp, records, tabId });

describe("releasePersisted", () => {
  it("disables Fetch on the root even with nothing persisted", async () => {
    const s = setup();
    expect(await run(s.cdp, [])).toEqual({ released: 0, failed: [] });
    expect(s.sent).toEqual([{ target: { tabId: 1 }, method: "Fetch.disable" }]);
  });

  it("continues each persisted pause of the tab, then disables root and each session", async () => {
    const s = setup();
    const r = await run(s.cdp, [
      { fetchRequestId: "a", tabId: 1 },
      { fetchRequestId: "b", sessionId: "F", tabId: 1 },
      { fetchRequestId: "c", sessionId: "F", tabId: 1 },
      { fetchRequestId: "x", sessionId: "G", tabId: 2 },
    ]);
    expect(r).toEqual({ released: 3, failed: [] });
    expect(s.sent).toEqual([
      { target: { tabId: 1 }, method: "Fetch.continueRequest", params: { requestId: "a" } },
      {
        target: { tabId: 1, sessionId: "F" },
        method: "Fetch.continueRequest",
        params: { requestId: "b" },
      },
      {
        target: { tabId: 1, sessionId: "F" },
        method: "Fetch.continueRequest",
        params: { requestId: "c" },
      },
      { target: { tabId: 1 }, method: "Fetch.disable" },
      { target: { tabId: 1, sessionId: "F" }, method: "Fetch.disable" },
    ]);
  });

  it("continues a persisted response-stage pause with continueResponse", async () => {
    const s = setup();
    await run(s.cdp, [{ fetchRequestId: "r", tabId: 1, stage: "response" }]);
    expect(s.sent[0]).toEqual({
      target: { tabId: 1 },
      method: "Fetch.continueResponse",
      params: { requestId: "r" },
    });
  });

  it("fails a persisted pause that must be terminated", async () => {
    const s = setup();
    await run(s.cdp, [{ fetchRequestId: "r", tabId: 1, stage: "response", terminate: true }]);
    expect(s.sent[0]).toEqual({
      target: { tabId: 1 },
      method: "Fetch.failRequest",
      params: { requestId: "r", errorReason: "BlockedByClient" },
    });
  });

  it("tolerates ids Chrome no longer knows and reports other errors", async () => {
    const s = setup((m, id) =>
      id === "gone"
        ? new CdpError(m, "Invalid InterceptionId.", -32602)
        : id === "bad"
          ? new Error("timed out")
          : null,
    );
    const r = await run(s.cdp, [
      { fetchRequestId: "gone", tabId: 1 },
      { fetchRequestId: "bad", tabId: 1 },
      { fetchRequestId: "ok", tabId: 1 },
    ]);
    expect(r).toEqual({ released: 1, failed: [{ fetchRequestId: "bad", error: "timed out" }] });
  });

  it("survives synchronous throws and a failing disable", async () => {
    const s = setup();
    vi.mocked(s.cdp.send).mockImplementation(() => {
      throw new Error("sync");
    });
    const r = await run(s.cdp, [{ fetchRequestId: "a", tabId: 1 }]);
    expect(r.failed).toEqual([{ fetchRequestId: "a", error: "sync" }]);
  });
});

describe("releasePersisted under load", () => {
  it("releases 500 persisted pauses with at most 16 calls in flight", async () => {
    let active = 0;
    let peak = 0;
    const cdp = {
      send: async (_t: CdpTarget, method: string) => {
        if (method !== "Fetch.continueRequest") return {};
        active++;
        peak = Math.max(peak, active);
        await new Promise<void>((r) => setTimeout(r, 1));
        active--;
        return {};
      },
    } as unknown as Cdp;
    const records: PausedRecord[] = Array.from({ length: 500 }, (_, i) => ({
      fetchRequestId: `r${i}`,
      tabId: 1,
    }));
    const result = await releasePersisted({ cdp, records, tabId: 1 });
    expect(result.released).toBe(500);
    expect(peak).toBeLessThanOrEqual(16);
  });
});
