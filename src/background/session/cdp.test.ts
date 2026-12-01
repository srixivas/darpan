import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CdpError, CdpTimeoutError, createCdp, type CdpTarget, type DebuggerApi } from "./cdp";

type EventListener = (target: CdpTarget, method: string, params?: unknown) => void;
type DetachListener = (target: CdpTarget, reason: string) => void;

function fakeApi(send: DebuggerApi["sendCommand"] = () => Promise.resolve({})) {
  const events = new Set<EventListener>();
  const detaches = new Set<DetachListener>();
  const api: DebuggerApi = {
    sendCommand: vi.fn(send),
    onEvent: (l) => (events.add(l), () => events.delete(l)),
    onDetach: (l) => (detaches.add(l), () => detaches.delete(l)),
  };
  return { api, events, detaches };
}

const tab: CdpTarget = { tabId: 1 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("send", () => {
  it("resolves the typed result and forwards params", async () => {
    const { api } = fakeApi(() => Promise.resolve({ body: "hi", base64Encoded: false }));
    const cdp = createCdp(api);
    const res = await cdp.send(tab, "Network.getResponseBody", { requestId: "r1" });
    expect(res.body).toBe("hi");
    expect(api.sendCommand).toHaveBeenCalledWith(tab, "Network.getResponseBody", {
      requestId: "r1",
    });
  });

  it("rejects with CdpTimeoutError naming the method", async () => {
    const { api } = fakeApi(() => new Promise(() => {}));
    const cdp = createCdp(api, { timeoutMs: 1000 });
    const p = cdp.send(tab, "Network.enable");
    const assertion = expect(p).rejects.toBeInstanceOf(CdpTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    await expect(p).rejects.toThrow(/Network\.enable/);
  });

  it("uses a 5000 ms default timeout", async () => {
    const { api } = fakeApi(() => new Promise(() => {}));
    const p = createCdp(api).send(tab, "Network.enable");
    const assertion = expect(p).rejects.toBeInstanceOf(CdpTimeoutError);
    await vi.advanceTimersByTimeAsync(4999);
    let settled = false;
    p.catch(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
  });

  it("maps JSON error payloads to CdpError with code", async () => {
    const msg = JSON.stringify({ code: -32000, message: "No resource" });
    const { api } = fakeApi(() => Promise.reject(new Error(msg)));
    const err = await createCdp(api)
      .send(tab, "Network.enable")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CdpError);
    expect(err).not.toBeInstanceOf(CdpTimeoutError);
    expect((err as CdpError).code).toBe(-32000);
    expect((err as CdpError).method).toBe("Network.enable");
    expect((err as CdpError).message).toContain("No resource");
  });

  it("maps plain error messages to CdpError without code", async () => {
    const { api } = fakeApi(() => Promise.reject(new Error("Debugger is not attached")));
    const err = await createCdp(api)
      .send(tab, "Network.enable")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CdpError);
    expect((err as CdpError).code).toBeUndefined();
    expect((err as CdpError).message).toContain("Debugger is not attached");
  });

  it("maps a synchronous throw from sendCommand to CdpError and clears the timer", async () => {
    const { api } = fakeApi(() => {
      throw new Error("Debugger is not attached");
    });
    const err = await createCdp(api)
      .send(tab, "Network.enable")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CdpError);
    expect((err as CdpError).method).toBe("Network.enable");
    expect((err as CdpError).message).toContain("Debugger is not attached");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses the message and code of a plain-object rejection", async () => {
    const { api } = fakeApi(() =>
      Promise.reject({ code: -32000, message: "No node with given id" }),
    );
    const err = await createCdp(api)
      .send(tab, "DOM.describeNode")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CdpError);
    expect((err as CdpError).code).toBe(-32000);
    expect((err as CdpError).message).toContain("No node with given id");
    expect((err as CdpError).message).not.toContain("[object Object]");
  });

  it("omits code for a plain-object rejection without a numeric code", async () => {
    const { api } = fakeApi(() => Promise.reject({ message: "Target closed" }));
    const err = await createCdp(api)
      .send(tab, "Network.enable")
      .catch((e: unknown) => e);
    expect((err as CdpError).code).toBeUndefined();
    expect((err as CdpError).message).toContain("Target closed");
  });

  it("clears the timer when a command settles before the timeout", async () => {
    const { api } = fakeApi(() => Promise.resolve({}));
    await createCdp(api, { timeoutMs: 1000 }).send(tab, "Network.enable");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores a late resolve or reject after the timeout", async () => {
    const pending: { resolve?: (v: unknown) => void; reject?: (e: unknown) => void } = {};
    const { api } = fakeApi(
      () =>
        new Promise((resolve, reject) => {
          pending.resolve = resolve;
          pending.reject = reject;
        }),
    );
    const p = createCdp(api, { timeoutMs: 1000 }).send(tab, "Network.enable");
    const assertion = expect(p).rejects.toBeInstanceOf(CdpTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;

    pending.resolve?.({ late: true });
    pending.reject?.(new Error("late failure"));
    for (let i = 0; i < 5; i++) await Promise.resolve();

    await expect(p).rejects.toBeInstanceOf(CdpTimeoutError);
  });
});

describe("on", () => {
  it("filters by method and passes target with sessionId", () => {
    const { api, events } = fakeApi();
    const cdp = createCdp(api);
    const handler = vi.fn();
    cdp.on("Network.requestWillBeSent", handler);
    const t: CdpTarget = { tabId: 1, sessionId: "s1" };
    for (const l of events) {
      l(t, "Network.loadingFinished", { requestId: "x" });
      l(t, "Network.requestWillBeSent", { requestId: "r" });
    }
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(t, { requestId: "r" });
  });

  it("unsubscribe stops delivery", () => {
    const { api, events } = fakeApi();
    const handler = vi.fn();
    const off = createCdp(api).on("Network.requestWillBeSent", handler);
    off();
    for (const l of events) l(tab, "Network.requestWillBeSent", {});
    expect(handler).not.toHaveBeenCalled();
  });

  it("a throwing handler does not stop others", () => {
    const { api, events } = fakeApi();
    const cdp = createCdp(api);
    const good = vi.fn();
    cdp.on("Network.requestWillBeSent", () => {
      throw new Error("boom");
    });
    cdp.on("Network.requestWillBeSent", good);
    expect(() => {
      for (const l of events) l(tab, "Network.requestWillBeSent", {});
    }).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
  });

  it("reports a throwing handler to onHandlerError and still runs the others", () => {
    const { api, events } = fakeApi();
    const onHandlerError = vi.fn();
    const cdp = createCdp(api, { onHandlerError });
    const boom = new Error("boom");
    const good = vi.fn();
    cdp.on("Network.requestWillBeSent", () => {
      throw boom;
    });
    cdp.on("Network.requestWillBeSent", good);
    for (const l of events) l(tab, "Network.requestWillBeSent", {});
    expect(onHandlerError).toHaveBeenCalledWith(boom, "Network.requestWillBeSent");
    expect(good).toHaveBeenCalledTimes(1);
  });

  it("logs a throwing handler to console.error by default", () => {
    const { api, events } = fakeApi();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("boom");
    createCdp(api).on("Network.requestWillBeSent", () => {
      throw boom;
    });
    for (const l of events) l(tab, "Network.requestWillBeSent", {});
    expect(spy).toHaveBeenCalledWith(
      "[darpan] CDP handler error",
      "Network.requestWillBeSent",
      boom,
    );
    spy.mockRestore();
  });

  it("types event params from the method name", () => {
    const { api, events } = fakeApi();
    const seen: string[] = [];
    createCdp(api).on("Network.requestWillBeSent", (_target, params) => {
      const id: string = params.requestId;
      // @ts-expect-error requestId is the only field this test relies on
      void params.notARealField;
      seen.push(id);
    });
    for (const l of events) l(tab, "Network.requestWillBeSent", { requestId: "r9" });
    expect(seen).toEqual(["r9"]);
  });
});

describe("onDetach", () => {
  it("passes through and unsubscribes", () => {
    const { api, detaches } = fakeApi();
    const handler = vi.fn();
    const off = createCdp(api).onDetach(handler);
    for (const l of detaches) l(tab, "target_closed");
    expect(handler).toHaveBeenCalledWith(tab, "target_closed");
    off();
    expect(detaches.size).toBe(0);
  });
});
