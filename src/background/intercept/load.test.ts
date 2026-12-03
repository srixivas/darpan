import type { Protocol } from "devtools-protocol";
import { describe, expect, it } from "vitest";
import type { Cdp, CdpTarget } from "../session/cdp";
import { createInterceptEngine } from "./engine";
import type { PausedRecord } from "./types";

// The engine under load: hundreds queued, pauses still arriving, a child that never answers.
// User actions must stay quick and nothing may be held back by background work.

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ROOT: CdpTarget = { tabId: 1 };
const CHILD: CdpTarget = { tabId: 1, sessionId: "child" };

function harness(
  opts: {
    stored?: PausedRecord[];
    saveMs?: number;
    childHangs?: () => boolean;
    withChild?: boolean;
  } = {},
) {
  const handlers = new Map<string, (t: CdpTarget, p: unknown) => void>();
  const sent: Array<{ method: string; at: number; requestId?: unknown }> = [];
  let active = 0;
  let peak = 0;
  const cdp = {
    send: async (t: CdpTarget, method: string, params?: Record<string, unknown>) => {
      sent.push({ method, at: performance.now(), requestId: params?.["requestId"] });
      if (t.sessionId && opts.childHangs?.() && method.startsWith("Fetch.e")) {
        return new Promise(() => undefined);
      }
      if (method.startsWith("Fetch.continue") || method === "Fetch.failRequest") {
        active++;
        peak = Math.max(peak, active);
        await sleep(1);
        active--;
      }
      return method === "Fetch.getResponseBody" ? { body: "ok", base64Encoded: false } : {};
    },
    on: (method: string, h: (t: CdpTarget, p: unknown) => void) => {
      handlers.set(method, h);
      return () => undefined;
    },
    onDetach: () => () => undefined,
  } as unknown as Cdp;
  const store = {
    load: () => Promise.resolve(opts.stored ?? ([] as PausedRecord[])),
    save: async (records: PausedRecord[]) => {
      saves.push(performance.now());
      if (opts.saveMs) await sleep(opts.saveMs);
      durable = records;
    },
  };
  const saves: number[] = [];
  let durable: PausedRecord[] = [];
  const engine = createInterceptEngine({
    cdp,
    tabId: () => 1,
    sessions: () => [
      { target: ROOT, type: "page" },
      ...(opts.withChild ? [{ target: CHILD, type: "iframe" }] : []),
    ],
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
  });
  const pause = (requestId: string, response = false) =>
    handlers.get("Fetch.requestPaused")?.(ROOT, {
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
      ...(response && {
        responseStatusCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "text/plain" }],
      }),
    } satisfies Protocol.Fetch.RequestPausedEvent);
  return { engine, sent, saves, pause, peak: () => peak, durable: () => durable };
}

describe("intercept engine under load", () => {
  it("forwards one item quickly while pauses keep arriving", async () => {
    const h = harness({ saveMs: 20 });
    await h.engine.recover(1);
    await h.engine.setEnabled(true);
    for (let i = 0; i < 500; i++) h.pause(`q${i}`);
    let flooding = true;
    const flood = (async () => {
      for (let i = 0; flooding; i++) {
        h.pause(`f${i}`);
        await sleep(5);
      }
    })();
    const took: number[] = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const id = h.engine.queue()[i]?.id ?? "";
      expect((await h.engine.forward(id)).ok).toBe(true);
      took.push(performance.now() - start);
    }
    flooding = false;
    await flood;
    expect(Math.max(...took)).toBeLessThan(150);
  });

  it("reads a response body within 100 ms of its pause during a flood with a slow store", async () => {
    const h = harness({ saveMs: 20 });
    await h.engine.recover(1);
    await h.engine.setResponses(true);
    const pausedAt = new Map<string, number>();
    for (let i = 0; i < 60; i++) {
      pausedAt.set(`f${i}`, performance.now());
      h.pause(`f${i}`, true);
      await sleep(5);
    }
    await sleep(150);
    const late = h.sent
      .filter((s) => s.method === "Fetch.getResponseBody")
      .map((s) => s.at - (pausedAt.get(String(s.requestId)) ?? s.at));
    expect(late).toHaveLength(60);
    expect(Math.max(...late)).toBeLessThan(100);
  });

  it("empties the queue under 500 ms on Forward all and on Intercept off with a hung child", async () => {
    for (const action of ["forwardAll", "off"] as const) {
      let hang = false;
      const h = harness({ withChild: true, childHangs: () => hang });
      await h.engine.recover(1);
      await h.engine.setEnabled(true);
      for (let i = 0; i < 500; i++) h.pause(`q${i}`);
      hang = true;
      const start = performance.now();
      const done = action === "off" ? h.engine.setEnabled(false) : h.engine.forwardAll();
      while (h.engine.queue().length > 0) await sleep(2);
      expect(performance.now() - start).toBeLessThan(500);
      await done;
      expect(h.engine.getState().requests).toBe(false);
    }
  }, 15_000);

  it("releases 500 items with at most 16 CDP calls in flight", async () => {
    const h = harness();
    await h.engine.recover(1);
    await h.engine.setEnabled(true);
    for (let i = 0; i < 500; i++) h.pause(`q${i}`);
    await h.engine.releaseAll();
    expect(h.engine.queue()).toEqual([]);
    expect(h.peak()).toBeLessThanOrEqual(16);
    expect(h.sent.filter((s) => s.method === "Fetch.continueRequest")).toHaveLength(500);
  });

  it("pauses the responses of 500 requests forwarded with response interception", async () => {
    const h = harness();
    await h.engine.recover(1);
    await h.engine.setEnabled(true);
    for (let i = 0; i < 500; i++) h.pause(`q${i}`);
    const ids = h.engine.queue().map((i) => i.id);
    await Promise.all(
      ids.map((id) => h.engine.forward(id, undefined, { interceptResponse: true })),
    );
    expect(h.engine.queue()).toEqual([]);
    for (let i = 0; i < 500; i++) h.pause(`q${i}`, true);
    expect(h.engine.queue().filter((i) => i.stage === "response")).toHaveLength(500);
  });

  it("writes the store a handful of times in a 500-pause burst", async () => {
    const h = harness({ saveMs: 5 });
    await h.engine.recover(1);
    await h.engine.setEnabled(true);
    h.saves.length = 0;
    for (let i = 0; i < 500; i++) {
      h.pause(`q${i}`);
      if (i % 50 === 0) await sleep(10);
    }
    await sleep(600);
    expect(h.saves.length).toBeLessThanOrEqual(5);
    expect(h.engine.queue()).toHaveLength(500);
  });

  it("never starts a body read before its terminate record is durable, at every kill point", async () => {
    for (const killAfterMs of [0, 5, 20, 45, 60, 80, 120, 300]) {
      const h = harness({ saveMs: 20 });
      await h.engine.recover(1);
      await h.engine.setResponses(true);
      h.pause("a", true);
      h.pause("b");
      await sleep(killAfterMs);
      // The worker dies here: only what the store holds and what was sent survives.
      const stored = h.durable();
      const readStarted = h.sent.some((s) => s.method === "Fetch.getResponseBody");
      if (readStarted) {
        expect(stored.some((r) => r.fetchRequestId === "a" && r.terminate === true)).toBe(true);
      }
      const restarted = harness({ stored });
      await restarted.engine.recover(1);
      const failed = restarted.sent.filter((s) => s.method === "Fetch.failRequest");
      const continued = restarted.sent.filter((s) => s.method.startsWith("Fetch.continue"));
      for (const r of stored) {
        const hit = [...failed, ...continued].filter((s) => s.requestId === r.fetchRequestId);
        expect(hit).toHaveLength(1);
        if (r.terminate) expect(failed.some((s) => s.requestId === r.fetchRequestId)).toBe(true);
      }
      expect(restarted.sent.some((s) => s.method === "Fetch.disable")).toBe(true);
    }
  });

  it("continues pauses arriving behind a slow lock as soon as Forward all is clicked", async () => {
    let hang = false;
    const h = harness({ withChild: true, childHangs: () => hang });
    await h.engine.recover(1);
    await h.engine.setEnabled(true);
    for (let i = 0; i < 20; i++) h.pause(`q${i}`);
    hang = true;
    void h.engine.setScope({ ...h.engine.getState().scope });
    const done = h.engine.forwardAll();
    await sleep(20);
    for (let i = 0; i < 20; i++) h.pause(`late${i}`);
    expect(h.engine.queue()).toEqual([]);
    expect(h.sent.filter((s) => String(s.requestId).startsWith("late"))).toHaveLength(20);
    await done;
  }, 15_000);

  it("keeps room for flagged responses past the cap", async () => {
    const h = harness();
    await h.engine.recover(1);
    await h.engine.setEnabled(true);
    for (let i = 0; i < 500; i++) h.pause(`q${i}`);
    h.pause("extra");
    expect(h.engine.queue()).toHaveLength(500);
    expect(h.engine.getState().overflow).toBe(1);
  });
});
