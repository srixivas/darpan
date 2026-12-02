import { describe, expect, it, vi } from "vitest";
import { CdpError, type Cdp, type CdpTarget } from "../session/cdp";
import { createIsolatedWorldRunner } from "./isolated-world";

function fakeCdp() {
  const handlers = new Map<string, Set<(t: CdpTarget, p: unknown) => void>>();
  const detaches = new Set<(t: CdpTarget, r: string) => void>();
  const calls: Array<{ target: CdpTarget; method: string; params?: unknown }> = [];
  let nextContext = 10;
  let evalImpl: (params: Record<string, unknown>) => Promise<unknown> = async () => ({
    result: { type: "string", value: "ok" },
  });

  const cdp = {
    send: vi.fn(async (target: CdpTarget, method: string, params?: Record<string, unknown>) => {
      calls.push({ target, method, params });
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main-frame" } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: nextContext++ };
      if (method === "Runtime.evaluate") return evalImpl(params ?? {});
      return {};
    }),
    on: (method: string, h: (t: CdpTarget, p: unknown) => void) => {
      const set = handlers.get(method) ?? new Set();
      handlers.set(method, set.add(h));
      return () => set.delete(h);
    },
    onDetach: (h: (t: CdpTarget, r: string) => void) => (detaches.add(h), () => detaches.delete(h)),
  } as unknown as Cdp;

  return {
    cdp,
    calls,
    setEval: (fn: typeof evalImpl) => (evalImpl = fn),
    emitNav: (tabId: number, frameId = "main-frame", type = "Document") => {
      handlers.get("Network.requestWillBeSent")?.forEach((h) => h({ tabId }, { frameId, type }));
    },
    emitDetach: (target: CdpTarget) => detaches.forEach((h) => h(target, "target_closed")),
  };
}

describe("createIsolatedWorldRunner", () => {
  it("creates and caches an isolated world per tab without calling Runtime.enable or Page.enable", async () => {
    const h = fakeCdp();
    const runner = createIsolatedWorldRunner(h.cdp);

    expect(await runner.evaluateFetch(1, "https://example.com/?__darpan=a", false)).toEqual({
      kind: "ok",
    });
    expect(await runner.evaluateFetch(1, "https://example.com/?__darpan=b", true)).toEqual({
      kind: "ok",
    });

    const methods = h.calls.map((c) => c.method);
    expect(methods).not.toContain("Runtime.enable");
    expect(methods).not.toContain("Page.enable");
    expect(methods).toEqual([
      "Page.getFrameTree",
      "Page.createIsolatedWorld",
      "Runtime.evaluate",
      "Runtime.evaluate",
    ]);
    expect(h.calls[2]?.params).toMatchObject({
      contextId: 10,
      awaitPromise: true,
      returnByValue: true,
    });
    expect(h.calls[3]?.params).toMatchObject({ contextId: 10 });
  });

  it("shares world creation across concurrent sends on the same tab", async () => {
    const h = fakeCdp();
    const runner = createIsolatedWorldRunner(h.cdp);
    await Promise.all([
      runner.evaluateFetch(1, "https://example.com/?__darpan=1", false),
      runner.evaluateFetch(1, "https://example.com/?__darpan=2", false),
    ]);
    expect(h.calls.filter((c) => c.method === "Page.createIsolatedWorld")).toHaveLength(1);
  });

  it("invalidates cache on main-frame Document navigation and detach, but not subframe navigation", async () => {
    const h = fakeCdp();
    const runner = createIsolatedWorldRunner(h.cdp);

    await runner.evaluateFetch(1, "https://example.com/?__darpan=1", false);
    h.emitNav(1, "sub-frame", "Document");
    await runner.evaluateFetch(1, "https://example.com/?__darpan=2", false);
    expect(h.calls.filter((c) => c.method === "Page.createIsolatedWorld")).toHaveLength(1);

    h.emitNav(1, "main-frame", "Document");
    await runner.evaluateFetch(1, "https://example.com/?__darpan=3", false);
    expect(h.calls.filter((c) => c.method === "Page.createIsolatedWorld")).toHaveLength(2);

    h.emitDetach({ tabId: 1, sessionId: "child" });
    await runner.evaluateFetch(1, "https://example.com/?__darpan=4", false);
    expect(h.calls.filter((c) => c.method === "Page.createIsolatedWorld")).toHaveLength(2);

    h.emitDetach({ tabId: 1 });
    await runner.evaluateFetch(1, "https://example.com/?__darpan=5", false);
    expect(h.calls.filter((c) => c.method === "Page.createIsolatedWorld")).toHaveLength(3);
  });

  it("retries once with a fresh isolated world when Runtime.evaluate reports a stale context", async () => {
    const h = fakeCdp();
    const runner = createIsolatedWorldRunner(h.cdp);
    await runner.evaluateFetch(1, "https://example.com/?__darpan=1", false);

    let attempt = 0;
    h.setEval(async (params) => {
      attempt++;
      if (attempt === 1) {
        expect(params.contextId).toBe(10);
        throw new CdpError("Runtime.evaluate", "Cannot find context with specified id", -32000);
      }
      expect(params.contextId).toBe(11);
      return { result: { type: "string", value: "ok" } };
    });

    expect(await runner.evaluateFetch(1, "https://example.com/?__darpan=2", false)).toEqual({
      kind: "ok",
    });
    expect(attempt).toBe(2);
  });

  it("does not retry stale context when canRetry returns false", async () => {
    const h = fakeCdp();
    const runner = createIsolatedWorldRunner(h.cdp);
    h.setEval(async () => {
      throw new CdpError("Runtime.evaluate", "Cannot find context with specified id", -32000);
    });
    await expect(
      runner.evaluateFetch(1, "https://example.com/?__darpan=1", false, () => false),
    ).rejects.toThrow(/Cannot find context/);
    expect(h.calls.filter((c) => c.method === "Runtime.evaluate")).toHaveLength(1);
  });

  it("surfaces fetch rejections and JS evaluation exceptions", async () => {
    const h = fakeCdp();
    const runner = createIsolatedWorldRunner(h.cdp);
    h.setEval(async () => ({
      result: { type: "string", value: "__darpan_err:TypeError: Failed to fetch" },
    }));
    expect(await runner.evaluateFetch(1, "https://example.com/?__darpan=1", false)).toEqual({
      kind: "fetch-rejected",
      message: "TypeError: Failed to fetch",
    });

    h.setEval(async () => ({
      result: { type: "undefined" },
      exceptionDetails: { text: "Uncaught", exception: { description: "SyntaxError: bad" } },
    }));
    expect(await runner.evaluateFetch(1, "https://example.com/?__darpan=2", false)).toEqual({
      kind: "eval-error",
      message: "SyntaxError: bad",
    });
  });
});
