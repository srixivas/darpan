import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionStateDto } from "../../shared/dto";

const mockSession = vi.hoisted(() => ({
  value: { kind: "detached" } as SessionStateDto,
}));

vi.mock("./bg-client", () => ({
  session: mockSession,
}));

import {
  REPEATER_FOCUS_KEY,
  REPEATER_FOCUS_MAX_AGE_MS,
  cancelRepeaterFocus,
  parseRepeaterFocusRequest,
  requestRepeaterFocus,
  watchRepeaterFocus,
} from "./focus-repeater";

beforeEach(() => {
  mockSession.value = { kind: "detached" };
});

afterEach(() => vi.unstubAllGlobals());

describe("parseRepeaterFocusRequest", () => {
  it("accepts a fresh valid request", () => {
    expect(
      parseRepeaterFocusRequest({ entryId: 12, target: "sidepanel", nonce: "n-1", at: 1000 }, 1500),
    ).toEqual({ entryId: 12, target: "sidepanel", nonce: "n-1" });
    expect(
      parseRepeaterFocusRequest(
        { entryId: 12, target: "sidepanel", nonce: "n-2", at: 1000, incognito: false, windowId: 4 },
        1500,
      ),
    ).toEqual({ entryId: 12, target: "sidepanel", nonce: "n-2", windowId: 4 });
    // The dashboard is routed through its URL hash, never through storage.
    expect(
      parseRepeaterFocusRequest({ entryId: 1, target: "dashboard", nonce: "n", at: 1000 }, 1500),
    ).toBeNull();
  });

  it("ignores stale, future, incognito, or malformed values", () => {
    expect(
      parseRepeaterFocusRequest(
        { entryId: 1, target: "sidepanel", nonce: "n-1", at: 1000 },
        1000 + REPEATER_FOCUS_MAX_AGE_MS + 1,
      ),
    ).toBeNull();
    expect(
      parseRepeaterFocusRequest({ entryId: 1, target: "sidepanel", nonce: "n-1", at: 5000 }, 1000),
    ).toBeNull();
    for (const bad of [
      null,
      undefined,
      {},
      { entryId: "1", target: "sidepanel", nonce: "n", at: 1000 },
      { entryId: 1, target: "popup", nonce: "n", at: 1000 },
      { entryId: 1, target: "sidepanel", nonce: "", at: 1000 },
      { entryId: 1.5, target: "sidepanel", nonce: "n", at: 1000 },
      { entryId: 1, target: "sidepanel", nonce: "n", at: 1000, incognito: true },
      { entryId: 1, target: "sidepanel", nonce: "n", at: 1000, incognito: "yes" },
    ]) {
      expect(parseRepeaterFocusRequest(bad, 1000)).toBeNull();
    }
  });
});

describe("requestRepeaterFocus", () => {
  function stubRequestChrome(
    opts: {
      inIncognitoContext?: boolean;
      activeIncognito?: boolean;
      attachedIncognito?: boolean;
      winIncognito?: boolean;
      failTabsQuery?: boolean;
      failTabsGet?: boolean;
    } = {},
  ) {
    const set = vi.fn(() => Promise.resolve());
    vi.stubGlobal("chrome", {
      extension: { inIncognitoContext: opts.inIncognitoContext ?? false },
      tabs: {
        query: vi.fn(async () => {
          if (opts.failTabsQuery) throw new Error("tabs query failed");
          return [{ id: 1, incognito: opts.activeIncognito ?? false }];
        }),
        get: vi.fn(async () => {
          if (opts.failTabsGet) throw new Error("tabs get failed");
          return { incognito: opts.attachedIncognito ?? false };
        }),
      },
      windows: {
        getCurrent: vi.fn(async () => ({ id: 4, incognito: opts.winIncognito ?? false })),
      },
      storage: { session: { set } },
    });
    return { set };
  }

  it("writes handoff request when non-incognito", async () => {
    const { set } = stubRequestChrome();
    requestRepeaterFocus(42, "sidepanel");
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    expect(set).toHaveBeenCalledWith({
      [REPEATER_FOCUS_KEY]: expect.objectContaining({
        entryId: 42,
        target: "sidepanel",
        windowId: 4,
        incognito: false,
      }),
    });
  });

  it("refuses to write handoffs from incognito context, incognito tab/window, or lookup failure", async () => {
    const s1 = stubRequestChrome({ inIncognitoContext: true });
    requestRepeaterFocus(1, "sidepanel");
    await Promise.resolve();
    await Promise.resolve();
    expect(s1.set).not.toHaveBeenCalled();

    const s2 = stubRequestChrome({ activeIncognito: true });
    requestRepeaterFocus(2, "sidepanel");
    await Promise.resolve();
    await Promise.resolve();
    expect(s2.set).not.toHaveBeenCalled();

    const s3 = stubRequestChrome({ winIncognito: true });
    requestRepeaterFocus(3, "sidepanel");
    await Promise.resolve();
    await Promise.resolve();
    expect(s3.set).not.toHaveBeenCalled();

    mockSession.value = {
      kind: "attached",
      tabId: 7,
      title: "Incog",
      url: "https://example.com/",
      children: [],
    };
    const s4 = stubRequestChrome({ attachedIncognito: true });
    requestRepeaterFocus(4, "sidepanel");
    await Promise.resolve();
    await Promise.resolve();
    expect(s4.set).not.toHaveBeenCalled();

    const s5 = stubRequestChrome({ failTabsGet: true });
    requestRepeaterFocus(5, "sidepanel");
    await Promise.resolve();
    await Promise.resolve();
    expect(s5.set).not.toHaveBeenCalled();

    mockSession.value = { kind: "detached" };
    const s6 = stubRequestChrome({ failTabsQuery: true, winIncognito: false });
    vi.stubGlobal("chrome", {
      extension: { inIncognitoContext: false },
      tabs: {
        query: vi.fn(async () => {
          throw new Error("boom");
        }),
      },
      storage: { session: { set: s6.set } },
    });
    requestRepeaterFocus(6, "sidepanel");
    await Promise.resolve();
    await Promise.resolve();
    expect(s6.set).not.toHaveBeenCalled();
  });
});

describe("watchRepeaterFocus", () => {
  type Change = (c: Record<string, { newValue?: unknown }>, area: string) => void;

  function stub(initial: unknown, inIncognitoContext = false) {
    let onChanged: Change | undefined;
    const remove = vi.fn(() => Promise.resolve());
    vi.stubGlobal("chrome", {
      extension: { inIncognitoContext },
      storage: {
        session: { get: vi.fn(() => Promise.resolve({ [REPEATER_FOCUS_KEY]: initial })), remove },
        onChanged: {
          addListener: (l: Change) => (onChanged = l),
          removeListener: vi.fn(),
        },
      },
    });
    return { remove, change: (c: Parameters<Change>[0], area = "session") => onChanged?.(c, area) };
  }

  it("consumes a pending request matching the target surface", async () => {
    const s = stub({ entryId: 9, target: "sidepanel", nonce: "n-9", at: Date.now() });
    const got = vi.fn();
    watchRepeaterFocus("sidepanel", got);
    await vi.waitFor(() => expect(got).toHaveBeenCalledWith({ entryId: 9, nonce: "n-9" }));
    expect(s.remove).toHaveBeenCalledWith(REPEATER_FOCUS_KEY);
  });

  it("leaves a request written for another window's panel unclaimed", async () => {
    const s = stub({ entryId: 9, target: "sidepanel", nonce: "n-9", at: Date.now(), windowId: 8 });
    vi.stubGlobal("chrome", {
      ...(globalThis as { chrome: object }).chrome,
      windows: { getCurrent: vi.fn(() => Promise.resolve({ id: 3 })) },
    });
    const got = vi.fn();
    watchRepeaterFocus("sidepanel", got);
    await new Promise((r) => setTimeout(r, 10));
    expect(got).not.toHaveBeenCalled();
    expect(s.remove).not.toHaveBeenCalled();
  });

  it("takes a request written for this panel's window", async () => {
    stub({ entryId: 9, target: "sidepanel", nonce: "n-9", at: Date.now(), windowId: 3 });
    vi.stubGlobal("chrome", {
      ...(globalThis as { chrome: object }).chrome,
      windows: { getCurrent: vi.fn(() => Promise.resolve({ id: 3 })) },
    });
    const got = vi.fn();
    watchRepeaterFocus("sidepanel", got);
    await vi.waitFor(() => expect(got).toHaveBeenCalledWith({ entryId: 9, nonce: "n-9" }));
  });

  it("ignores requests targeting a different surface, non-session area, or incognito receiver", async () => {
    const s = stub({ entryId: 9, target: "sidepanel", nonce: "n-9", at: Date.now() });
    const dash = vi.fn();
    watchRepeaterFocus("dashboard", dash);
    await new Promise((r) => setTimeout(r, 5));
    expect(dash).not.toHaveBeenCalled();
    expect(s.remove).not.toHaveBeenCalled();

    const got = vi.fn();
    const s2 = stub({ entryId: 1, target: "sidepanel", nonce: "stale", at: 1 });
    watchRepeaterFocus("sidepanel", got);
    await new Promise((r) => setTimeout(r, 5));
    expect(got).not.toHaveBeenCalled();

    s2.change(
      {
        [REPEATER_FOCUS_KEY]: {
          newValue: { entryId: 5, target: "sidepanel", nonce: "n-5", at: Date.now() },
        },
      },
      "local",
    );
    expect(got).not.toHaveBeenCalled();

    s2.change(
      {
        [REPEATER_FOCUS_KEY]: {
          newValue: { entryId: 5, target: "sidepanel", nonce: "n-5", at: Date.now() },
        },
      },
      "session",
    );
    await vi.waitFor(() => expect(got).toHaveBeenCalledWith({ entryId: 5, nonce: "n-5" }));

    const incogGot = vi.fn();
    stub({ entryId: 11, target: "sidepanel", nonce: "n-11", at: Date.now() }, true);
    watchRepeaterFocus("sidepanel", incogGot);
    await Promise.resolve();
    await Promise.resolve();
    expect(incogGot).not.toHaveBeenCalled();
  });
});

describe("cancelRepeaterFocus", () => {
  function stubStore(stored: unknown) {
    const remove = vi.fn(() => Promise.resolve());
    vi.stubGlobal("chrome", {
      storage: {
        session: { get: vi.fn(() => Promise.resolve({ [REPEATER_FOCUS_KEY]: stored })), remove },
      },
    });
    return { remove };
  }

  it("removes its own request and reports it free", async () => {
    const s = stubStore({ nonce: "n-1" });
    await expect(cancelRepeaterFocus(Promise.resolve("n-1"))).resolves.toBe(true);
    expect(s.remove).toHaveBeenCalledWith(REPEATER_FOCUS_KEY);
  });

  it("leaves a request that was already taken or replaced, and reports it not free", async () => {
    const taken = stubStore(undefined);
    await expect(cancelRepeaterFocus(Promise.resolve("n-1"))).resolves.toBe(false);
    expect(taken.remove).not.toHaveBeenCalled();
    const newer = stubStore({ nonce: "n-2" });
    await expect(cancelRepeaterFocus(Promise.resolve("n-1"))).resolves.toBe(false);
    expect(newer.remove).not.toHaveBeenCalled();
  });

  it("a refused request (no nonce) is free", async () => {
    stubStore(undefined);
    await expect(cancelRepeaterFocus(Promise.resolve(null))).resolves.toBe(true);
  });
});
