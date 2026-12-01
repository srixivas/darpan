import { describe, expect, it, vi } from "vitest";
import type { Cdp } from "../session/cdp";
import { continueAt } from "./release";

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
