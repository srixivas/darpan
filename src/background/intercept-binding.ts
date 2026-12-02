import { createWish, type InterceptSettings, type Toggles } from "./intercept-settings";
import { createSerial } from "./intercept/serial";
import type { InterceptEngine, InterceptState } from "./intercept/types";
import type { Cdp } from "./session/cdp";
import { relistChildren } from "./session/children";
import type { SessionManager, SessionState } from "./session/manager";

type Engine = Omit<InterceptEngine, "childExtras">;

/** The engine as the UI drives it: toggles are the user's wish, applied when a tab and UI exist. */
export interface InterceptBinding extends Engine {
  /** Restores the session and loads the settings; call once, synchronously at startup. */
  start(): Promise<void>;
  /** Attach/detach for the UI: interception is released and switched off first. */
  attach(tabId: number): Promise<void>;
  detach(): Promise<void>;
  uiConnected(): void;
  /**
   * The last UI going away turns the engine off (releasing every pause: nobody is left to forward
   * one) but keeps the wish, so reopening Darpan resumes interception.
   */
  uiDisconnected(): Promise<void>;
}

const tabOf = (s: SessionState): number | null =>
  s.kind === "attached" || s.kind === "attaching" ? s.tabId : null;

export function bindIntercept(deps: {
  manager: Pick<SessionManager, "attach" | "detach" | "restore" | "getState" | "onState">;
  engine: Engine;
  cdp: Pick<Cdp, "send">;
  settings: InterceptSettings;
  log?: (msg: string, err: unknown) => void;
}): InterceptBinding {
  const { manager, engine, cdp, settings } = deps;
  const log = deps.log ?? ((msg, err) => console.warn(`[darpan] ${msg}`, err));
  const wish = createWish(settings, log);
  let loaded = false;
  let uis = 0;
  let current: number | null = null;
  let restoring = false;
  let relistTab: number | null = null;
  // Lifecycle steps run in order: recover before enable, release before detach.
  const serial = createSerial();

  const attachedTab = (): number | null => {
    const s = manager.getState();
    return s.kind === "attached" ? s.tabId : null;
  };

  /**
   * A restored session doesn't know the children attached in the previous worker lifetime, so
   * they never get Fetch.enable; relisting makes the manager set each one up again.
   */
  async function relist(tabId: number): Promise<boolean> {
    if (relistTab !== tabId) return false;
    relistTab = null;
    try {
      await relistChildren(cdp, tabId);
      return true;
    } catch (err) {
      log("relisting children failed: Target.setAutoAttach", err);
      return false;
    }
  }

  async function turn(stage: keyof Toggles, on: boolean): Promise<void> {
    const tab = attachedTab();
    const relisted = on && tab !== null && (await relist(tab));
    const set = (): Promise<void> =>
      stage === "requests" ? engine.setEnabled(on) : engine.setResponses(on);
    await set();
    // Relisted children are set up as their attachedToTarget events arrive. One handled before
    // the stage was on got no Fetch.enable extra, and one recorded after the enable read the
    // session list was missed by it; a second apply reaches every child recorded by now.
    if (relisted) await set();
  }

  /** Brings the engine in line with the wish, once there is a tab and someone to forward pauses. */
  async function sync(): Promise<void> {
    const tab = attachedTab();
    if (!loaded || uis === 0 || tab === null) return;
    // Runs once per worker lifetime; a no-op after the attach handler's call.
    await engine.recover(tab);
    const now = engine.getState();
    const wanted = wish.get();
    if (wanted.requests || now.requests) await turn("requests", wanted.requests);
    if (wanted.responses || now.responses) await turn("responses", wanted.responses);
  }

  /** Nothing may pause between here and the debugger going away (stuck reads, P3b Q7). */
  async function quiesce(): Promise<void> {
    const now = engine.getState();
    if (now.responses) await engine.setResponses(false);
    if (now.requests) await engine.setEnabled(false);
    await engine.releaseAll();
  }

  manager.onState((s) => {
    if (s.kind === "attaching") return;
    if (s.kind === "attached") {
      if (s.tabId === current) return; // a child list update
      const tabId = s.tabId;
      current = tabId;
      relistTab = restoring ? tabId : null;
      void serial(async () => {
        await engine.recover(tabId);
        await sync();
      });
      return;
    }
    current = null;
    relistTab = null;
    // A voluntary detach was released already and a closed tab took its pauses with it; this
    // catches whatever is left, e.g. after a failed attach.
    void serial(async () => {
      if (engine.queue().length > 0) await engine.releaseAll();
    });
  });

  async function loadSettings(): Promise<void> {
    await wish.load((scope) => engine.setScope(scope));
    loaded = true;
    await serial(sync);
  }

  async function engineOff(): Promise<void> {
    await engine.setResponses(false);
    await engine.setEnabled(false);
  }

  return {
    start() {
      restoring = true;
      const restored = manager
        .restore()
        .catch((err: unknown) => log("session restore failed", err))
        .finally(() => (restoring = false));
      return Promise.all([restored, loadSettings()]).then(() => undefined);
    },
    // Quiesce and the session change are one serial step, so no toggle lands in between.
    async attach(tabId) {
      const owned = tabOf(manager.getState());
      if (owned === null || owned === tabId) return manager.attach(tabId);
      await serial(async () => {
        await quiesce();
        await manager.attach(tabId);
      });
    },
    detach: () =>
      serial(async () => {
        await quiesce();
        await manager.detach();
      }),
    uiConnected() {
      uis++;
      if (uis === 1) void serial(sync);
    },
    uiDisconnected() {
      uis = Math.max(0, uis - 1);
      if (uis > 0) return Promise.resolve();
      return serial(engineOff);
    },
    getState: (): InterceptState => ({ ...engine.getState(), ...wish.get() }),
    queue: () => engine.queue(),
    onChange(l) {
      const offWish = wish.onChange(l);
      const offEngine = engine.onChange(l);
      return () => {
        offWish();
        offEngine();
      };
    },
    recover: (tabId) => engine.recover(tabId),
    setEnabled(on) {
      wish.set({ ...wish.get(), requests: on });
      return serial(() => turn("requests", on));
    },
    setResponses(on) {
      wish.set({ ...wish.get(), responses: on });
      return serial(() => turn("responses", on));
    },
    setScope(scope) {
      wish.saveScope(scope);
      return engine.setScope(scope);
    },
    forwardAll() {
      wish.set({ ...wish.get(), requests: false });
      return serial(() => engine.forwardAll());
    },
    releaseAll: () => engine.releaseAll(),
    forward: (id, raw, opts) => engine.forward(id, raw, opts),
    drop: (id) => engine.drop(id),
    forwardMany: (ids) => engine.forwardMany(ids),
    dropMany: (ids) => engine.dropMany(ids),
    setDraft: (id, owner, edited) => engine.setDraft(id, owner, edited),
    hasDraft: (id, excluding) => engine.hasDraft(id, excluding),
    forgetDrafts: (owner) => engine.forgetDrafts(owner),
  };
}
