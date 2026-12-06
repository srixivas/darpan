import { describe, expect, it, vi } from "vitest";
import type { ResponseMode } from "../shared/dto";
import { DEFAULT_SCOPE, type Scope } from "../shared/filter/scope";
import { bindIntercept } from "./intercept-binding";
import type { InterceptSettings } from "./intercept-settings";
import type { InterceptState, PausedItem } from "./intercept/types";
import type { Cdp, CdpTarget } from "./session/cdp";
import type { SessionState } from "./session/state";

const SCOPE: Scope = { ...DEFAULT_SCOPE, methods: ["POST"] };
const attached = (tabId: number, url = "https://example.com/"): SessionState => ({
  kind: "attached",
  tabId,
  title: "",
  url,
  children: [],
});
const flush = () => new Promise((r) => setTimeout(r, 0));

type Stored = { scope?: unknown; toggles?: unknown };

function harness(
  opts: {
    stored?: Stored;
    restoreTo?: number;
    loadGate?: Promise<void>;
    attachedUrl?: string;
  } = {},
) {
  const log: string[] = [];
  let state: SessionState = { kind: "detached" };
  const stateListeners = new Set<(s: SessionState) => void>();
  const setState = (s: SessionState) => {
    state = s;
    for (const l of stateListeners) l(s);
  };
  const manager = {
    getState: () => state,
    onState: (l: (s: SessionState) => void) => (
      stateListeners.add(l),
      () => stateListeners.delete(l)
    ),
    attach: vi.fn(async (id: number) => {
      log.push(`manager.attach ${id}`);
      setState({ kind: "attaching", tabId: id });
      setState(attached(id, opts.attachedUrl));
    }),
    detach: vi.fn(async () => {
      // The debugger goes away a while after the call, as chrome.debugger.detach does.
      await flush();
      log.push("manager.detach");
      setState({ kind: "detached", reason: "user" });
    }),
    restore: vi.fn(async () => {
      log.push("manager.restore");
      if (opts.restoreTo === undefined) return;
      setState({ kind: "attaching", tabId: opts.restoreTo });
      setState(attached(opts.restoreTo));
    }),
  };

  let es: InterceptState = {
    requests: false,
    requestsPhase: "off",
    seq: 0,
    uncovered: 0,
    responses: false,
    responseMode: "off",
    scope: DEFAULT_SCOPE,
    overflow: 0,
  };
  let queue: PausedItem[] = [];
  const changeListeners = new Set<() => void>();
  const engine = {
    getState: () => es,
    queue: () => queue,
    onChange: (l: () => void) => (changeListeners.add(l), () => changeListeners.delete(l)),
    recover: vi.fn(async (tabId: number) => void log.push(`recover ${tabId}`)),
    setEnabled: vi.fn(async (on: boolean) => {
      log.push(`setEnabled ${on}`);
      es = { ...es, requests: on, requestsPhase: on ? "on" : "off" };
      changeListeners.forEach((l) => l());
    }),
    setResponses: vi.fn(async (on: boolean, mode?: ResponseMode) => {
      const resolved = mode ?? (on ? "all" : "off");
      log.push(`setResponses ${resolved}`);
      es = { ...es, responses: resolved === "all", responseMode: resolved };
      changeListeners.forEach((l) => l());
    }),
    setScope: vi.fn(async (s: Scope) => {
      log.push("setScope");
      es = { ...es, scope: s };
    }),
    releaseAll: vi.fn(async () => {
      log.push("releaseAll");
      queue = [];
    }),
    forwardAll: vi.fn(async () => {
      log.push("forwardAll");
      es = { ...es, requests: false, requestsPhase: "off" };
    }),
    forward: vi.fn(),
    drop: vi.fn(),
    loadBody: vi.fn(),
    stopQueuing: vi.fn(),
    forwardMany: vi.fn(),
    dropMany: vi.fn(),
    setDraft: vi.fn(),
    hasDraft: vi.fn(() => false),
    forgetDrafts: vi.fn(),
  };
  const send = vi.fn(async (t: CdpTarget, method: string, params?: { autoAttach?: boolean }) => {
    log.push(`${method} ${"tabId" in t ? t.tabId : "?"} ${params?.autoAttach ?? ""}`.trim());
    return {};
  });
  const cdp = { send } as unknown as Pick<Cdp, "send">;
  const saved: Array<[string, unknown]> = [];
  const settings: InterceptSettings = {
    load: async () => {
      await opts.loadGate;
      return { scope: opts.stored?.scope, toggles: opts.stored?.toggles };
    },
    saveScope: async (s) => void saved.push(["scope", s]),
    saveToggles: async (t) => void saved.push(["toggles", t]),
  };
  const binding = bindIntercept({ manager, engine, cdp, settings, log: () => undefined });
  return {
    binding,
    engine,
    manager,
    cdp: { send },
    log,
    saved,
    setState,
    setQueue: (q: PausedItem[]) => (queue = q),
    setEngineState: (s: Partial<InterceptState>) => (es = { ...es, ...s }),
  };
}

const item = { id: "root:1" } as PausedItem;

describe("startup", () => {
  it("restores the session and loads a valid persisted scope", async () => {
    const h = harness({ stored: { scope: SCOPE } });
    await h.binding.start();
    expect(h.manager.restore).toHaveBeenCalled();
    expect(h.engine.setScope).toHaveBeenCalledWith(SCOPE);
  });

  it("ignores a malformed persisted scope or toggles", async () => {
    const h = harness({
      stored: { scope: { ...SCOPE, methods: ["get"] }, toggles: { requests: "yes" } },
    });
    await h.binding.start();
    expect(h.engine.setScope).not.toHaveBeenCalled();
    expect(h.binding.getState().requests).toBe(false);
  });

  it("recovers first, then re-applies persisted toggles once a UI is connected", async () => {
    const h = harness({ restoreTo: 5, stored: { toggles: { requests: true, responses: true } } });
    await h.binding.start();
    await flush();
    expect(h.log).toEqual(["manager.restore", "recover 5", "setScope"]);
    h.binding.uiConnected();
    await flush();
    expect(h.log.slice(3)).toEqual([
      "recover 5",
      "Target.setAutoAttach 5 false",
      "Target.setAutoAttach 5 true",
      "setEnabled true",
      "setEnabled true",
      "setResponses all",
    ]);
  });

  it("does not re-apply toggles without a tab session", async () => {
    const h = harness({ stored: { toggles: { requests: true, responses: false } } });
    h.binding.uiConnected();
    await h.binding.start();
    await flush();
    expect(h.engine.setEnabled).not.toHaveBeenCalled();
    expect(h.binding.getState().requests).toBe(true);
  });

  it("a toggle set by the UI before the settings load wins", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const h = harness({
      stored: { scope: SCOPE, toggles: { requests: true, responses: true } },
      loadGate: gate,
    });
    const started = h.binding.start();
    h.binding.uiConnected();
    await h.binding.setEnabled(false);
    await h.binding.setScope(DEFAULT_SCOPE);
    open();
    await started;
    await flush();
    expect(h.binding.getState().requests).toBe(false);
    expect(h.binding.getState().responses).toBe(false);
    expect(h.engine.setScope).toHaveBeenCalledTimes(1);
  });
});

describe("attach lifecycle", () => {
  it("recovers then re-applies on each newly attached tab, without relisting children", async () => {
    const h = harness({ stored: { toggles: { requests: true, responses: false } } });
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await flush();
    expect(h.log.slice(0, 3)).toEqual(["manager.restore", "manager.attach 3", "recover 3"]);
    expect(h.log).toContain("setEnabled true");
    expect(h.log).not.toContain("setResponses all");
    expect(h.cdp.send).not.toHaveBeenCalled();
  });

  it("ignores repeated attached states for the same tab (child updates)", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await flush();
    const before = h.log.length;
    h.setState(attached(3));
    await flush();
    expect(h.log).toHaveLength(before);
  });

  it("turns interception off and releases everything before switching tabs", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    await h.binding.setResponses(true);
    h.log.length = 0;
    await h.binding.attach(4);
    await flush();
    expect(h.log).toEqual([
      "setResponses marked",
      "setEnabled false",
      "releaseAll",
      "manager.attach 4",
      "recover 4",
      "recover 4",
      "setEnabled true",
      "setResponses all",
    ]);
    expect(h.binding.getState()).toMatchObject({ requests: true, responses: true });
  });

  it("does not release anything when attaching the tab already owned", async () => {
    const h = harness();
    await h.binding.start();
    await h.binding.attach(3);
    h.log.length = 0;
    await h.binding.attach(3);
    expect(h.log).toEqual(["manager.attach 3"]);
  });

  it("releases everything before a user detach", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    h.log.length = 0;
    await h.binding.detach();
    expect(h.log).toEqual(["setEnabled false", "releaseAll", "manager.detach"]);
    expect(h.binding.getState().requests).toBe(true);
  });

  it("a toggle sent during a detach runs after the debugger is gone", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    h.log.length = 0;
    const detaching = h.binding.detach();
    const toggled = h.binding.setResponses(true);
    await Promise.all([detaching, toggled]);
    expect(h.log.indexOf("manager.detach")).toBeLessThan(h.log.indexOf("setResponses all"));
  });

  it("clears a leftover queue when the session ends in detached or error", async () => {
    const h = harness();
    await h.binding.start();
    await h.binding.attach(3);
    h.setQueue([item]);
    h.setState({ kind: "error", tabId: 3, message: "x" });
    await flush();
    expect(h.engine.releaseAll).toHaveBeenCalledTimes(1);
    h.setState({ kind: "detached", reason: "tab-closed" });
    await flush();
    expect(h.engine.releaseAll).toHaveBeenCalledTimes(1);
  });
});

describe("child relisting after restore", () => {
  it("relists children once, when interception is first turned on", async () => {
    const h = harness({ restoreTo: 5 });
    await h.binding.start();
    h.binding.uiConnected();
    await flush();
    expect(h.cdp.send).not.toHaveBeenCalled();
    await h.binding.setEnabled(true);
    await h.binding.setResponses(true);
    const relists = h.log.filter((l) => l.startsWith("Target.setAutoAttach"));
    expect(relists).toEqual(["Target.setAutoAttach 5 false", "Target.setAutoAttach 5 true"]);
    expect(h.log.indexOf("Target.setAutoAttach 5 true")).toBeLessThan(
      h.log.indexOf("setEnabled true"),
    );
  });

  it("applies the stage again after relisting, for children recorded late", async () => {
    const h = harness({ restoreTo: 5 });
    await h.binding.start();
    h.binding.uiConnected();
    await flush();
    await h.binding.setResponses(true);
    expect(h.log.slice(-4)).toEqual([
      "Target.setAutoAttach 5 false",
      "Target.setAutoAttach 5 true",
      "setResponses all",
      "setResponses all",
    ]);
  });

  it("does not relist after a fresh user attach", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    expect(h.cdp.send).not.toHaveBeenCalled();
  });

  it("a failed relist still enables interception", async () => {
    const h = harness({ restoreTo: 5 });
    h.cdp.send.mockRejectedValueOnce(new Error("gone"));
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.setEnabled(true);
    expect(h.engine.setEnabled).toHaveBeenCalledWith(true);
  });
});

describe("UI presence", () => {
  it("the last UI going turns the engine off but keeps the persisted wish", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    await h.binding.setResponses(true);
    const savedBefore = h.saved.length;
    h.log.length = 0;
    await h.binding.uiDisconnected();
    expect(h.log).toEqual([]);
    await h.binding.uiDisconnected();
    expect(h.log).toEqual(["setResponses off", "setEnabled false"]);
    expect(h.engine.getState()).toMatchObject({
      requests: false,
      responses: false,
      responseMode: "off",
    });
    expect(h.binding.getState()).toMatchObject({
      requests: true,
      responses: true,
      responseMode: "all",
    });
    expect(h.saved).toHaveLength(savedBefore);
    expect(h.saved.at(-1)).toEqual([
      "toggles",
      { requests: true, responses: true, responseMode: "all" },
    ]);
  });

  it("reopening a UI re-applies the wish; nothing is held while none is open", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    await h.binding.setResponses(false, "marked");
    await h.binding.uiDisconnected();
    // Without a UI, a newly attached tab must not start pausing.
    await h.binding.attach(4);
    await flush();
    expect(h.engine.getState().requests).toBe(false);
    expect(h.engine.getState().responseMode).toBe("off");
    h.log.length = 0;
    h.binding.uiConnected();
    await flush();
    expect(h.log).toEqual(["recover 4", "setEnabled true", "setResponses marked"]);
    expect(h.engine.getState().requests).toBe(true);
    expect(h.engine.getState().responseMode).toBe("marked");
    expect(h.saved.at(-1)).toEqual([
      "toggles",
      { requests: true, responses: false, responseMode: "marked" },
    ]);
  });
});

describe("notice after an unattended release", () => {
  it("says how many requests were released and keeps the wish", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    h.setQueue([item, item, item]);
    await h.binding.uiDisconnected();
    const state = h.binding.getState();
    expect(state.notice).toMatch(/3 requests were released/);
    expect(state.requests).toBe(true);
  });

  it("is also shown when nothing was queued but interception was on", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    await h.binding.uiDisconnected();
    expect(h.binding.getState().notice).toMatch(/paused/);
    expect(h.binding.getState().notice).not.toMatch(/released/);
  });

  it("is not shown when interception was never on", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.uiDisconnected();
    expect(h.binding.getState().notice).toBeUndefined();
  });

  it("is cleared when the user toggles interception again", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    await h.binding.uiDisconnected();
    expect(h.binding.getState().notice).toBeDefined();
    h.binding.uiConnected();
    await h.binding.setEnabled(false);
    expect(h.binding.getState().notice).toBeUndefined();
  });

  it("stays through a reconnect until dismissed, and dismissing notifies listeners", async () => {
    const h = harness();
    await h.binding.start();
    h.binding.uiConnected();
    await h.binding.attach(3);
    await h.binding.setEnabled(true);
    h.setQueue([item]);
    await h.binding.uiDisconnected();
    h.binding.uiConnected();
    await flush();
    expect(h.binding.getState().notice).toMatch(/1 request was released/);
    const seq = h.binding.getState().seq;
    const changed = vi.fn();
    h.binding.onChange(changed);
    h.binding.dismissNotice();
    expect(h.binding.getState().notice).toBeUndefined();
    expect(h.binding.getState().seq).toBeGreaterThan(seq);
    expect(changed).toHaveBeenCalled();
  });
});

describe("UI commands", () => {
  it("persists toggles and scope", async () => {
    const h = harness();
    await h.binding.start();
    await h.binding.setEnabled(true);
    await h.binding.setResponses(false, "marked");
    await h.binding.setResponses(true);
    await h.binding.setScope(SCOPE);
    expect(h.saved).toEqual([
      ["toggles", { requests: true, responses: false, responseMode: "marked" }],
      ["toggles", { requests: true, responses: false, responseMode: "marked" }],
      ["toggles", { requests: true, responses: true, responseMode: "all" }],
      ["scope", SCOPE],
    ]);
    expect(h.engine.setScope).toHaveBeenCalledWith(SCOPE);
  });

  it("forwardAll turns request interception off in the persisted toggles", async () => {
    const h = harness();
    await h.binding.start();
    await h.binding.setEnabled(true);
    await h.binding.forwardAll();
    expect(h.engine.forwardAll).toHaveBeenCalled();
    expect(h.binding.getState().requests).toBe(false);
    expect(h.saved.at(-1)).toEqual([
      "toggles",
      { requests: false, responses: false, responseMode: "marked" },
    ]);
  });

  it("notifies listeners when the desired toggles change", async () => {
    const h = harness();
    await h.binding.start();
    const l = vi.fn();
    h.binding.onChange(l);
    await h.binding.setEnabled(true);
    expect(l).toHaveBeenCalled();
  });

  it("reports the engine scope with the desired toggles", async () => {
    const h = harness();
    await h.binding.start();
    h.setEngineState({ scope: SCOPE, requests: false });
    await h.binding.setEnabled(true);
    await h.binding.detach();
    expect(h.binding.getState()).toMatchObject({
      requests: true,
      requestsPhase: "on",
      responses: false,
      responseMode: "marked",
      scope: SCOPE,
      overflow: 0,
    });
  });
});

describe("request phases", () => {
  async function attachedHarness() {
    const h = harness({ restoreTo: 5 });
    await h.binding.start();
    h.binding.uiConnected();
    await flush();
    return h;
  }

  it("shows a wish the engine has not reached as enabling, then on", async () => {
    const h = await attachedHarness();
    let finish: () => void = () => undefined;
    h.engine.setEnabled.mockImplementationOnce(async (on: boolean) => {
      await new Promise<void>((resolve) => (finish = resolve));
      h.setEngineState({ requests: on, requestsPhase: on ? "on" : "off" });
    });
    const seq = h.binding.getState().seq;
    const done = h.binding.setEnabled(true);
    expect(h.binding.getState()).toMatchObject({ requests: false, requestsPhase: "enabling" });
    expect(h.binding.getState().seq).toBeGreaterThan(seq);
    await flush();
    finish();
    await done;
    expect(h.binding.getState()).toMatchObject({ requests: true, requestsPhase: "on" });
  });

  it("keeps the wish when the engine could not enable, and shows the failure", async () => {
    const h = await attachedHarness();
    h.engine.setEnabled.mockImplementation(async () => {
      h.setEngineState({ requests: false, requestsPhase: "off", requestsError: "no debugger" });
    });
    await h.binding.setEnabled(true);
    expect(h.binding.getState()).toMatchObject({
      requests: false,
      requestsPhase: "off",
      requestsError: "no debugger",
    });
    expect(h.saved.at(-1)).toEqual(["toggles", expect.objectContaining({ requests: true })]);
  });

  it("shows a wish to turn off as disabling while the engine is still on", async () => {
    const h = await attachedHarness();
    await h.binding.setEnabled(true);
    h.engine.setEnabled.mockImplementationOnce(() => new Promise(() => undefined));
    void h.binding.setEnabled(false);
    expect(h.binding.getState()).toMatchObject({ requests: true, requestsPhase: "disabling" });
  });
});

describe("browser startup resume banner", () => {
  it("resets stored requests:true on browser startup, exposes resumeBanner, and clears on dismiss or resume", async () => {
    const h = harness({ stored: { toggles: { requests: true, responses: false } } });
    const startDone = h.binding.start();
    const startupDone = h.binding.onBrowserStartup();
    await Promise.all([startDone, startupDone]);
    h.binding.uiConnected();
    await flush();

    expect(h.binding.getState()).toMatchObject({
      requests: false,
      requestsPhase: "off",
      resumeBanner: true,
    });

    const seqBeforeDismiss = h.binding.getState().seq;
    h.binding.dismissResumeBanner();
    expect(h.binding.getState().resumeBanner).toBeUndefined();
    expect(h.binding.getState().requests).toBe(false);
    expect(h.binding.getState().seq).toBeGreaterThan(seqBeforeDismiss);
  });

  it("clears resumeBanner when requests are enabled", async () => {
    const h = harness({ restoreTo: 5, stored: { toggles: { requests: true, responses: false } } });
    const startDone = h.binding.start();
    const startupDone = h.binding.onBrowserStartup();
    await Promise.all([startDone, startupDone]);
    h.binding.uiConnected();
    await flush();
    expect(h.binding.getState().resumeBanner).toBe(true);

    await h.binding.setEnabled(true);
    expect(h.binding.getState()).toMatchObject({
      requests: true,
      requestsPhase: "on",
    });
    expect(h.binding.getState().resumeBanner).toBeUndefined();
  });
});

describe("default scope seeding", () => {
  it("seeds scope from the attached tab URL when no scope is stored and keeps requests off", async () => {
    const h = harness({ attachedUrl: "http://localhost:8080/app" });
    await h.binding.start();
    await h.binding.attach(3);
    await flush();
    const expected: Scope = {
      ...DEFAULT_SCOPE,
      include: [{ pattern: "^https?://localhost:8080/", regex: true }],
    };
    expect(h.engine.setScope).toHaveBeenCalledWith(expected);
    expect(h.binding.getState().scope).toEqual(expected);
    expect(h.binding.getState().requests).toBe(false);
    expect(h.saved).toContainEqual(["scope", expected]);
  });

  it("never overwrites a previously stored scope on attach", async () => {
    const h = harness({
      stored: { scope: DEFAULT_SCOPE },
      attachedUrl: "http://localhost:8080/app",
    });
    await h.binding.start();
    await h.binding.attach(3);
    await flush();
    expect(h.engine.setScope).toHaveBeenCalledTimes(1);
    expect(h.engine.setScope).toHaveBeenCalledWith(DEFAULT_SCOPE);
    expect(h.saved).toEqual([]);
  });

  it("does not overwrite a stored scope when restore finishes before settings load", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const h = harness({ stored: { scope: SCOPE }, restoreTo: 5, loadGate: gate });
    const started = h.binding.start();
    await flush();
    expect(h.engine.setScope).not.toHaveBeenCalled();
    open();
    await started;
    await flush();
    expect(h.engine.setScope).toHaveBeenCalledTimes(1);
    expect(h.engine.setScope).toHaveBeenCalledWith(SCOPE);
    expect(h.saved).toEqual([]);
  });

  it("does not seed for non-http(s) URLs", async () => {
    const h = harness({ attachedUrl: "chrome://settings" });
    await h.binding.start();
    await h.binding.attach(3);
    await flush();
    expect(h.engine.setScope).not.toHaveBeenCalled();
    expect(h.saved).toEqual([]);
  });
});
