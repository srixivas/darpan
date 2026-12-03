import type { Protocol } from "devtools-protocol";
import { describe, expect, it, vi } from "vitest";
import type { Cdp, CdpTarget } from "../session/cdp";
import { createInterceptEngine } from "./engine";
import type { PausedRecord } from "./types";

// A hostile page can fire pauses faster than anyone forwards them: the queue must stay bounded,
// every pause past the cap must be released at once, and storage must not see one write each.

type Sent = { method: string; params?: Record<string, unknown> };
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function harness(maxQueue?: number) {
  const handlers = new Map<string, (t: CdpTarget, p: unknown) => void>();
  const sent: Sent[] = [];
  const cdp = {
    send: (_t: CdpTarget, method: string, params?: Record<string, unknown>) => {
      sent.push(params ? { method, params } : { method });
      const read = method === "Fetch.getResponseBody";
      return Promise.resolve(read ? { body: "ok", base64Encoded: false } : {});
    },
    on: (method: string, h: (t: CdpTarget, p: unknown) => void) => {
      handlers.set(method, h);
      return () => undefined;
    },
    onDetach: () => () => undefined,
  } as unknown as Cdp;
  const saved: PausedRecord[][] = [];
  const store = {
    load: () => Promise.resolve([]),
    save: vi.fn((r: PausedRecord[]) => (saved.push(r), Promise.resolve())),
  };
  const engine = createInterceptEngine({
    cdp,
    tabId: () => 1,
    sessions: () => [{ target: { tabId: 1 }, type: "page" }],
    store,
    collector: {
      markIntercept: () => undefined,
      pendingResponseExtra: () => undefined,
      initiatorFor: () => undefined,
      onInitiator: () => () => undefined,
    },
    badge: () => undefined,
    now: () => 1,
    log: () => undefined,
    writeIntervalMs: 0,
    ...(maxQueue !== undefined && { maxQueue }),
  });
  const pause = (requestId: string, o: Partial<Protocol.Fetch.RequestPausedEvent> = {}) =>
    handlers.get("Fetch.requestPaused")?.({ tabId: 1 }, {
      requestId,
      frameId: "fr",
      resourceType: "Fetch",
      request: {
        url: `https://example.com/${requestId}`,
        method: "GET",
        headers: {},
        initialPriority: "High",
        referrerPolicy: "no-referrer",
      },
      ...o,
    } satisfies Protocol.Fetch.RequestPausedEvent);
  const released = (method: string) =>
    sent.filter((s) => s.method === method).map((s) => s.params?.["requestId"]);
  return { engine, sent, saved, store, pause, released };
}

async function on(h: ReturnType<typeof harness>, stage: "requests" | "responses" = "requests") {
  await h.engine.recover(1);
  await (stage === "requests" ? h.engine.setEnabled(true) : h.engine.setResponses(true));
  h.sent.length = 0;
  h.store.save.mockClear();
}

describe("paused queue flood", () => {
  it("queues at most 500 of 1,000 pauses and continues the rest at once", async () => {
    const h = harness();
    await on(h);
    for (let i = 0; i < 1000; i++) h.pause(`r${i}`);
    expect(h.engine.queue()).toHaveLength(500);
    // Released synchronously, in the same turn as their pause: nothing waits on the full queue.
    const continued = h.released("Fetch.continueRequest");
    expect(continued).toHaveLength(500);
    expect(continued[0]).toBe("r500");
    expect(continued.at(-1)).toBe("r999");
    expect(h.engine.getState().overflow).toBe(500);
  });

  it("coalesces the queue writes of a flood", async () => {
    const h = harness();
    await on(h);
    for (let i = 0; i < 1000; i++) h.pause(`r${i}`);
    await flush();
    expect(h.store.save.mock.calls.length).toBeLessThanOrEqual(2);
    // Recovery still sees every queued pause.
    expect(h.saved.at(-1)).toHaveLength(500);
  });

  it("caps response pauses too, continuing them without a body read", async () => {
    const h = harness(3);
    await on(h, "responses");
    const response = { responseStatusCode: 200, responseHeaders: [] };
    for (let i = 0; i < 5; i++) h.pause(`r${i}`, response);
    expect(h.engine.queue()).toHaveLength(3);
    expect(h.released("Fetch.continueResponse")).toEqual(["r3", "r4"]);
    await flush();
    expect(h.released("Fetch.getResponseBody")).toEqual(["r0", "r1", "r2"]);
    expect(h.engine.getState().overflow).toBe(2);
  });

  it("takes new pauses again once there is room, and forgets the overflow once empty", async () => {
    const h = harness(2);
    await on(h);
    h.pause("a");
    h.pause("b");
    h.pause("c");
    expect(h.engine.getState().overflow).toBe(1);
    await h.engine.forward("root:a");
    h.pause("d");
    expect(h.engine.queue().map((i) => i.id)).toEqual(["root:b", "root:d"]);
    expect(h.engine.getState().overflow).toBe(1);
    await h.engine.releaseAll();
    expect(h.engine.getState().overflow).toBe(0);
  });

  it("notifies listeners of the overflow", async () => {
    const h = harness(1);
    await on(h);
    h.pause("a");
    const l = vi.fn();
    h.engine.onChange(l);
    h.pause("b");
    expect(l).toHaveBeenCalled();
  });
});
