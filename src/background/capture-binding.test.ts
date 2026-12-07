import { describe, expect, it, vi } from "vitest";
import { bindCapture } from "./capture-binding";
import type { SessionState } from "./session/state";

function setup() {
  let listener!: (s: SessionState) => void;
  const stops: Array<ReturnType<typeof vi.fn>> = [];
  const collector = {
    setTabTitle: vi.fn(),
    setIncognito: vi.fn(),
    start: vi.fn((tabId: number) => {
      void tabId;
      const stop = vi.fn();
      stops.push(stop);
      return stop;
    }),
  };
  let onTitle!: (tabId: number, title: string) => void;
  const lookups = new Map<number, boolean | undefined>();
  bindCapture({ onState: (l) => ((listener = l), () => undefined) }, collector, {
    onTitle: (l) => void (onTitle = l),
    isIncognito: async (id) => lookups.get(id),
  });
  return {
    title: (id: number, t: string) => onTitle(id, t),
    emit: (s: SessionState) => listener(s),
    collector,
    stops,
    lookups,
  };
}

const attached = (tabId: number): SessionState => ({
  kind: "attached",
  tabId,
  title: "t",
  url: "https://example.com/",
  children: [],
});

describe("bindCapture", () => {
  it("follows title changes and navigation of the captured tab only", () => {
    const h = setup();
    h.emit({ kind: "attaching", tabId: 1 });
    h.title(1, "Next page");
    h.title(2, "Other tab");
    expect(h.collector.setTabTitle.mock.calls).toEqual([["Next page"]]);
    h.emit({ kind: "detached" });
    h.title(1, "Late");
    expect(h.collector.setTabTitle).toHaveBeenCalledTimes(1);
  });
  it("passes the tab title once attached", () => {
    const h = setup();
    h.emit({ kind: "attaching", tabId: 1 });
    expect(h.collector.setTabTitle).not.toHaveBeenCalled();
    h.emit(attached(1));
    expect(h.collector.setTabTitle).toHaveBeenCalledWith("t");
  });
  it("starts on attaching, not later, so first requests are kept", () => {
    const h = setup();
    h.emit({ kind: "attaching", tabId: 1 });
    expect(h.collector.start).toHaveBeenCalledWith(1);
  });
  it("does not restart on attached or child updates for the same tab", () => {
    const h = setup();
    h.emit({ kind: "attaching", tabId: 1 });
    h.emit(attached(1));
    h.emit(attached(1));
    expect(h.collector.start).toHaveBeenCalledTimes(1);
  });
  it("starts for a new tab when attaching elsewhere", () => {
    const h = setup();
    h.emit({ kind: "attaching", tabId: 1 });
    h.emit({ kind: "attaching", tabId: 2 });
    expect(h.collector.start).toHaveBeenCalledTimes(2);
    expect(h.collector.start).toHaveBeenLastCalledWith(2);
  });
  it.each<SessionState>([
    { kind: "detached", reason: "user" },
    { kind: "error", tabId: 1, message: "x" },
  ])("stops on %j", (s) => {
    const h = setup();
    h.emit({ kind: "attaching", tabId: 1 });
    h.emit(s);
    expect(h.stops[0]).toHaveBeenCalledTimes(1);
    h.emit(s);
    expect(h.stops[0]).toHaveBeenCalledTimes(1);
  });
  it("starts if attached is the first state seen", () => {
    const h = setup();
    h.emit(attached(5));
    expect(h.collector.start).toHaveBeenCalledWith(5);
  });
  it("records the tab's incognito state once known, and nothing when it cannot be told", async () => {
    const h = setup();
    h.lookups.set(1, true);
    h.emit({ kind: "attaching", tabId: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.collector.setIncognito).toHaveBeenCalledWith(true);
    h.emit({ kind: "attaching", tabId: 2 });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.collector.setIncognito).toHaveBeenCalledTimes(1);
  });
});
