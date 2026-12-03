import { describe, expect, it, vi } from "vitest";
import type { Cdp, CdpTarget } from "../session/cdp";
import { createCollector } from "./collector";
import * as fx from "./fixtures";
import type { CollectorDeps } from "./types";

type Handler = (t: CdpTarget, p: never) => void;
const TAB = 7;
const root: CdpTarget = { tabId: TAB };

function setup(opts: Partial<CollectorDeps> = {}) {
  const handlers = new Map<string, Set<Handler>>();
  let body = "aGVsbG8=";
  const sent: string[] = [];
  const cdp = {
    send: vi.fn((_t: CdpTarget, method: string) => {
      sent.push(method);
      return Promise.resolve({ body, base64Encoded: true });
    }),
    on: (method: string, h: Handler) => {
      const set = handlers.get(method) ?? new Set();
      handlers.set(method, set.add(h));
      return () => set.delete(h);
    },
    onDetach: () => () => undefined,
  } as unknown as Cdp;
  const collector = createCollector({ cdp, contextTypeOf: () => "page", ...opts });
  const emit = (name: string, params: unknown) =>
    handlers.get(`Network.${name}`)?.forEach((h) => h(root, params as never));
  const flush = () => new Promise((r) => setTimeout(r, 0));
  /** One whole request lifecycle. */
  const run = async (id: string, type: "Fetch" | "Image" = "Fetch", encoded = 5) => {
    emit("requestWillBeSent", fx.requestWillBeSent({ requestId: id, type }));
    emit("responseReceived", fx.responseReceived(id, { type }));
    emit("loadingFinished", fx.loadingFinished(id, { encodedDataLength: encoded }));
    await flush();
  };
  const retained = (): number =>
    collector
      .entries()
      .reduce(
        (n, e) => n + (e.request.body?.base64.length ?? 0) + (e.response?.body?.base64.length ?? 0),
        0,
      );
  return { collector, emit, flush, run, sent, retained, setBody: (b: string) => (body = b) };
}

describe("history byte budget", () => {
  it("keeps every entry but evicts the oldest bodies once the budget is exceeded", async () => {
    const s = setup({ bodyBudgetBytes: 5_000 });
    s.setBody("A".repeat(1_000));
    s.collector.start(TAB);
    for (let i = 0; i < 40; i++) await s.run(`r${i}`);
    expect(s.collector.entries()).toHaveLength(40);
    expect(s.retained()).toBeLessThanOrEqual(5_000);
    const [first, last] = [s.collector.entries()[0], s.collector.entries()[39]];
    expect(first?.response?.body).toEqual({ base64: "", unavailable: "evicted" });
    expect(last?.response?.body?.base64).toHaveLength(1_000);
  });

  it("holds under 10 MB bodies", async () => {
    const s = setup({ bodyBudgetBytes: 25 * 1024 * 1024 });
    s.setBody("A".repeat(10 * 1024 * 1024));
    s.collector.start(TAB);
    for (let i = 0; i < 6; i++) await s.run(`r${i}`, "Fetch", 1024);
    expect(s.retained()).toBeLessThanOrEqual(25 * 1024 * 1024);
    expect(s.collector.entries()).toHaveLength(6);
  });

  it("emits the evicted entries so the UI updates", async () => {
    const s = setup({ bodyBudgetBytes: 1_500 });
    s.setBody("A".repeat(1_000));
    const seen: number[] = [];
    s.collector.onChange((c) =>
      c.forEach((e) => e.response?.body?.unavailable === "evicted" && seen.push(e.id)),
    );
    s.collector.start(TAB);
    await s.run("a");
    await s.run("b");
    expect(seen).toEqual([1]);
  });

  it("stops tracking the bytes of entries that left the ring", async () => {
    const s = setup({ capacity: 2, bodyBudgetBytes: 1_500 });
    s.setBody("A".repeat(1_000));
    s.collector.start(TAB);
    for (let i = 0; i < 5; i++) await s.run(`r${i}`);
    expect(s.collector.entries().filter((e) => e.response?.body?.base64)).toHaveLength(1);
  });
});

describe("request bodies", () => {
  const post = (s: ReturnType<typeof setup>, id: string, bytes: number) =>
    s.emit(
      "requestWillBeSent",
      fx.requestWillBeSent({ requestId: id, method: "POST", postData: "A".repeat(bytes) }),
    );

  it("survive response eviction, because they cannot be fetched again", async () => {
    const s = setup({ bodyBudgetBytes: 1_500 });
    s.setBody("A".repeat(1_000));
    s.collector.start(TAB);
    for (const id of ["a", "b", "c"]) {
      post(s, id, 100);
      s.emit("responseReceived", fx.responseReceived(id));
      s.emit("loadingFinished", fx.loadingFinished(id));
      await s.flush();
    }
    const [first] = s.collector.entries();
    expect(first?.response?.body?.unavailable).toBe("evicted");
    expect(first?.request.body?.base64).toBeTruthy();
    expect(first?.request.body?.unavailable).toBeUndefined();
  });

  it("are evicted oldest-first only under their own cap", () => {
    const s = setup({ requestBodyBudgetBytes: 420 });
    s.collector.start(TAB);
    for (const id of ["a", "b", "c", "d"]) post(s, id, 100);
    const bodies = s.collector.entries().map((e) => e.request.body?.unavailable ?? "kept");
    expect(bodies).toEqual(["evicted", "kept", "kept", "kept"]);
  });
});

describe("lazy bodies", () => {
  it("does not auto-fetch images and marks them not loaded", async () => {
    const s = setup();
    s.collector.start(TAB);
    await s.run("img", "Image");
    expect(s.sent).not.toContain("Network.getResponseBody");
    expect(s.collector.entries()[0]?.response?.body).toEqual({
      base64: "",
      unavailable: "not loaded",
    });
  });

  it("does not auto-fetch bodies above the auto-fetch size but still loads them on demand", async () => {
    const s = setup({ autoFetchBodyBytes: 100 });
    s.collector.start(TAB);
    await s.run("big", "Fetch", 500);
    expect(s.collector.entries()[0]?.response?.body?.unavailable).toBe("not loaded");
    await s.collector.loadBody(1);
    expect(s.collector.get(1)?.response?.body).toEqual({ base64: "aGVsbG8=" });
  });

  it("reloads an evicted body", async () => {
    const s = setup({ bodyBudgetBytes: 1_500 });
    s.setBody("A".repeat(1_000));
    s.collector.start(TAB);
    await s.run("a");
    await s.run("b");
    expect(s.collector.get(1)?.response?.body?.unavailable).toBe("evicted");
    await s.collector.loadBody(1);
    expect(s.collector.get(1)?.response?.body?.base64).toHaveLength(1_000);
    expect(s.collector.get(2)?.response?.body?.unavailable).toBe("evicted");
  });

  it("ignores loadBody for unknown ids and bodies that are already present", async () => {
    const s = setup();
    s.collector.start(TAB);
    await s.run("a");
    const before = s.sent.length;
    await s.collector.loadBody(1);
    await s.collector.loadBody(99);
    expect(s.sent).toHaveLength(before);
  });

  it("stores a body over the per-entry cap as truncated", async () => {
    const s = setup({ maxBodyBytes: 100 });
    s.setBody("A".repeat(400));
    s.collector.start(TAB);
    await s.run("a", "Fetch", 50);
    const body = s.collector.entries()[0]?.response?.body;
    expect(body?.truncated).toBe(true);
    expect(body?.base64).toHaveLength(132);
  });
});

describe("internal maps", () => {
  it("return to baseline after 2000 finished requests", async () => {
    const s = setup({ capacity: 50 });
    s.collector.start(TAB);
    const base = s.collector.sizes();
    for (let i = 0; i < 2000; i++) {
      const id = `r${i}`;
      s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: id }));
      s.emit("requestWillBeSentExtraInfo", fx.requestExtra(id, { A: "1" }));
      s.emit("responseReceived", fx.responseReceived(id));
      s.emit("responseReceivedExtraInfo", fx.responseExtra(id, { A: "1" }));
      s.emit("loadingFinished", fx.loadingFinished(id));
      await Promise.resolve();
    }
    await s.flush();
    const after = s.collector.sizes();
    expect(after.slots).toBe(base.slots);
    expect(after.fetching).toBe(0);
    expect(after.budgeted).toBeLessThanOrEqual(50);
    expect(after.latest).toBeLessThanOrEqual(50);
  });

  it("sweeps slots whose ExtraInfo never completes and stray ExtraInfo", () => {
    let now = 0;
    const s = setup({ now: () => now });
    s.collector.start(TAB);
    for (let i = 0; i < 300; i++) {
      s.emit("responseReceivedExtraInfo", fx.responseExtra(`stray${i}`, { A: "1" }));
    }
    expect(s.collector.sizes().slots).toBeGreaterThan(0);
    now = 10 * 60_000;
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "live" }));
    for (let i = 0; i < 300; i++) {
      s.emit("responseReceivedExtraInfo", fx.responseExtra(`later${i}`, { A: "1" }));
    }
    expect(s.collector.sizes().slots).toBeLessThanOrEqual(301);
    expect(s.collector.sizes().slots).toBeLessThan(600);
  });

  it("caps the ExtraInfo queue of one request", () => {
    const s = setup();
    s.collector.start(TAB);
    for (let i = 0; i < 500; i++)
      s.emit("requestWillBeSentExtraInfo", fx.requestExtra("x", { A: String(i) }));
    expect(s.collector.sizes().queuedExtra).toBeLessThanOrEqual(64);
  });

  it("clear and stop empty everything", async () => {
    const s = setup();
    const stop = s.collector.start(TAB);
    await s.run("a");
    s.emit("requestWillBeSent", fx.requestWillBeSent({ requestId: "open" }));
    stop();
    s.collector.clear();
    expect(s.collector.sizes()).toEqual({
      slots: 0,
      latest: 0,
      fetching: 0,
      budgeted: 0,
      queuedExtra: 0,
    });
  });
});
