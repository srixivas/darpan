import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeTab, trackActiveTab } from "./active-tab";

type Tab = { id?: number; title?: string; url?: string };
type Listener = (...a: never[]) => void;

function stub(query: (q: unknown) => Promise<Tab[]>, windowId?: number) {
  const listeners = {
    activated: new Set<Listener>(),
    updated: new Set<Listener>(),
  };
  const evt = (set: Set<Listener>) => ({
    addListener: (l: Listener) => set.add(l),
    removeListener: (l: Listener) => set.delete(l),
  });
  vi.stubGlobal("chrome", {
    windows: { getCurrent: vi.fn(() => Promise.resolve({ id: windowId })) },
    tabs: {
      query: vi.fn(query),
      onActivated: evt(listeners.activated),
      onUpdated: evt(listeners.updated),
    },
  });
  const fire = (set: Set<Listener>, ...args: unknown[]) =>
    set.forEach((l) => (l as (...a: unknown[]) => void)(...args));
  return { listeners, fire };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const page = (id: number, url = "https://example.com/"): Tab => ({ id, title: `T${id}`, url });

beforeEach(() => {
  activeTab.value = null;
  vi.stubGlobal("window", new EventTarget());
});
afterEach(() => vi.unstubAllGlobals());

describe("trackActiveTab", () => {
  it("publishes an http(s) active tab", async () => {
    stub(async () => [page(1)]);
    const stop = trackActiveTab();
    await flush();
    expect(activeTab.value).toEqual({ id: 1, title: "T1", url: "https://example.com/" });
    stop();
  });

  it("a non-http tab or no tab is null", async () => {
    const s = stub(async () => [page(1, "chrome://settings")]);
    const stop = trackActiveTab();
    await flush();
    expect(activeTab.value).toBeNull();
    s.listeners.activated.clear();
    stop();
  });

  it("ignores an out-of-order reply", async () => {
    const resolvers: ((t: Tab[]) => void)[] = [];
    const s = stub(() => new Promise<Tab[]>((r) => resolvers.push(r)));
    const stop = trackActiveTab();
    s.fire(s.listeners.activated);
    // The second query answers first; the stale first answer must not overwrite it.
    resolvers[1]?.([page(2)]);
    await flush();
    resolvers[0]?.([page(1)]);
    await flush();
    expect(activeTab.value?.id).toBe(2);
    stop();
  });

  it("onUpdated only refreshes for the active tab, or for any tab while none is active", async () => {
    const s = stub(async () => [page(1)]);
    const stop = trackActiveTab();
    await flush();
    const query = chrome.tabs.query as ReturnType<typeof vi.fn>;
    query.mockClear();
    s.fire(s.listeners.updated, 9, { url: "https://other.example/" });
    expect(query).not.toHaveBeenCalled();
    s.fire(s.listeners.updated, 1, { status: "loading" });
    expect(query).not.toHaveBeenCalled();
    s.fire(s.listeners.updated, 1, { title: "x" });
    expect(query).toHaveBeenCalledTimes(1);
    activeTab.value = null;
    s.fire(s.listeners.updated, 9, { url: "https://other.example/" });
    expect(query).toHaveBeenCalledTimes(2);
    stop();
  });

  it("ignores tab switches in other windows", async () => {
    const s = stub(async () => [page(1)], 7);
    const stop = trackActiveTab();
    await flush();
    const query = chrome.tabs.query as ReturnType<typeof vi.fn>;
    query.mockClear();
    s.fire(s.listeners.activated, { tabId: 3, windowId: 8 });
    expect(query).not.toHaveBeenCalled();
    s.fire(s.listeners.activated, { tabId: 3, windowId: 7 });
    expect(query).toHaveBeenCalledTimes(1);
    stop();
  });

  it("removes every listener on cleanup", async () => {
    const s = stub(async () => [page(1)]);
    const stop = trackActiveTab();
    await flush();
    stop();
    expect(s.listeners.activated.size).toBe(0);
    expect(s.listeners.updated.size).toBe(0);
  });
});
