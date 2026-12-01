import { afterEach, describe, expect, it, vi } from "vitest";
import type { CdpTarget } from "./cdp";
import { chromeDebuggerApi } from "./chrome-debugger";

type AnyListener = (...args: unknown[]) => void;

/** Minimal chrome.debugger stub: only the members the adapter touches. */
function stubChromeDebugger() {
  const eventListeners = new Set<AnyListener>();
  const detachListeners = new Set<AnyListener>();
  const debuggerStub = {
    sendCommand: vi.fn(() => Promise.resolve({})),
    onEvent: {
      addListener: (l: AnyListener) => eventListeners.add(l),
      removeListener: (l: AnyListener) => eventListeners.delete(l),
    },
    onDetach: {
      addListener: (l: AnyListener) => detachListeners.add(l),
      removeListener: (l: AnyListener) => detachListeners.delete(l),
    },
  };
  vi.stubGlobal("chrome", { debugger: debuggerStub } as unknown as typeof chrome);
  return { eventListeners, detachListeners };
}

afterEach(() => vi.unstubAllGlobals());

describe("chromeDebuggerApi source mapping", () => {
  it("delivers events from a tab source with its sessionId", () => {
    const { eventListeners } = stubChromeDebugger();
    const listener = vi.fn();
    chromeDebuggerApi().onEvent(listener);
    for (const l of eventListeners) l({ tabId: 7, sessionId: "s1" }, "Page.frameNavigated", {});
    expect(listener).toHaveBeenCalledWith({ tabId: 7, sessionId: "s1" }, "Page.frameNavigated", {});
  });

  it("ignores events whose source has neither tabId nor targetId", () => {
    const { eventListeners } = stubChromeDebugger();
    const listener = vi.fn();
    chromeDebuggerApi().onEvent(listener);
    for (const l of eventListeners) l({}, "Network.requestWillBeSent", {});
    expect(listener).not.toHaveBeenCalled();
  });

  it("delivers detach from a target source and ignores sources with no id", () => {
    const { detachListeners } = stubChromeDebugger();
    const listener = vi.fn<(target: CdpTarget, reason: string) => void>();
    chromeDebuggerApi().onDetach(listener);
    for (const l of detachListeners) l({}, "target_closed");
    expect(listener).not.toHaveBeenCalled();
    for (const l of detachListeners) l({ targetId: "t1" }, "target_closed");
    expect(listener).toHaveBeenCalledWith({ targetId: "t1" }, "target_closed");
  });
});
