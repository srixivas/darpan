import { describe, expect, it, vi } from "vitest";
import type { Cdp } from "../session/cdp";
import { continueAt, releaseItem } from "./release";
import type { PausedItem } from "./types";

function fake(fail: Set<string> = new Set()) {
  const calls: string[] = [];
  const cdp = {
    send: vi.fn((_t: unknown, method: string) => {
      calls.push(method);
      return fail.has(method) ? Promise.reject(new Error("no")) : Promise.resolve({});
    }),
  } as unknown as Cdp;
  return { cdp, calls };
}

describe("continueAt", () => {
  it("continues a request-stage pause with continueRequest", async () => {
    const f = fake();
    await continueAt(f.cdp, { tabId: 1 }, "r", "request");
    expect(f.calls).toEqual(["Fetch.continueRequest"]);
  });

  it("prefers continueResponse at the response stage, falling back to continueRequest", async () => {
    const ok = fake();
    await continueAt(ok.cdp, { tabId: 1 }, "r", "response");
    expect(ok.calls).toEqual(["Fetch.continueResponse"]);
    const f = fake(new Set(["Fetch.continueResponse"]));
    await continueAt(f.cdp, { tabId: 1 }, "r", "response");
    expect(f.calls).toEqual(["Fetch.continueResponse", "Fetch.continueRequest"]);
  });
});

describe("releaseItem", () => {
  const item: PausedItem = {
    id: "root:r:response",
    stage: "response",
    fetchRequestId: "r",
    target: { tabId: 1 },
    request: { method: "GET", url: "https://example.com/", httpVersion: "HTTP/1.1", headers: [] },
    resourceType: "Fetch",
    pausedAt: 0,
    mustTerminate: true,
  };

  it("fails an item that must be terminated, also as the fallback", async () => {
    const plain = fake();
    await releaseItem(plain.cdp, item, null, []);
    expect(plain.calls).toEqual(["Fetch.failRequest"]);
    const f = fake(new Set(["Fetch.fulfillRequest"]));
    const first = () =>
      f.cdp.send({ tabId: 1 }, "Fetch.fulfillRequest", { requestId: "r", responseCode: 200 });
    const out = await releaseItem(f.cdp, item, first, []);
    expect(out.ok).toBe(false);
    expect(f.calls).toEqual(["Fetch.fulfillRequest", "Fetch.failRequest"]);
  });
});
