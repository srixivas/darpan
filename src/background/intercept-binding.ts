import type { Scope } from "../shared/filter/scope";
import { isScope } from "../shared/filter/scope-guard";
import { createSerial } from "./intercept/serial";
import type { InterceptEngine, InterceptState } from "./intercept/types";
import type { Cdp } from "./session/cdp";
import { AUTO_ATTACH } from "./session/children";
import type { SessionManager, SessionState } from "./session/manager";

export type Toggles = { requests: boolean; responses: boolean };

/** User settings kept across browser restarts (chrome.storage.local in prod); loads unvalidated. */
export interface InterceptSettings {
  load(): Promise<{ scope: unknown; toggles: unknown }>;
  saveScope(scope: Scope): Promise<void>;
  saveToggles(toggles: Toggles): Promise<void>;
}

type Engine = Pick<
  InterceptEngine,
  | "getState"
  | "queue"
  | "onChange"
  | "recover"
  | "setEnabled"
  | "setResponses"
  | "setScope"
  | "releaseAll"
  | "forward"
  | "drop"
  | "forwardMany"
  | "dropMany"
  | "forwardAll"
>;

/** The engine as the UI drives it: toggles are the user's wish, applied when a tab and UI exist. */
export interface InterceptBinding extends Engine {
  /** Restores the session and loads the settings; call once, synchronously at startup. */
  start(): Promise<void>;
  /** Attach/detach for the UI: interception is released and switched off first. */
  attach(tabId: number): Promise<void>;
  detach(): Promise<void>;
  uiConnected(): void;
  /** The last UI going away turns both stages off: nobody is left to forward a pause. */
  uiDisconnected(): Promise<void>;
}

const OFF: Toggles = { requests: false, responses: false };

const isToggles = (v: unknown): v is Toggles =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as Toggles).requests === "boolean" &&
  typeof (v as Toggles).responses === "boolean";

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
  let wanted: Toggles = { ...OFF };
  // A UI choice made before the settings load must not be overwritten by it.
  const touched = { toggles: false, scope: false };
  let loaded = false;
  let uis = 0;
  let current: number | null = null;
  let restoring = false;
  let relistTab: number | null = null;
  const listeners = new Set<() => void>();
  // Lifecycle steps run in order: recover before enable, release before detach.
  const serial = createSerial();

  const attachedTab = (): number | null => {
    const s = manager.getState();
    return s.kind === "attached" ? s.tabId : null;
  };

  function want(next: Toggles): void {
    wanted = next;
    touched.toggles = true;
    settings.saveToggles({ ...next }).catch((err: unknown) => log("saving toggles failed", err));
    for (const l of listeners) l();
  }

  /**
   * A restored session doesn't know the children attached in the previous worker lifetime, so
   * they never get Fetch.enable. Repeating setAutoAttach with the same params re-emits nothing;
   * switching it off and on detaches and re-attaches every child, and the manager's handler sets
   * each one up again with the intercept extras (P3c spike).
   */
  async function relist(tabId: number): Promise<void> {
    if (relistTab !== tabId) return;
    relistTab = null;
    try {
      await cdp.send({ tabId }, "Target.setAutoAttach", { ...AUTO_ATTACH, autoAttach: false });
      await cdp.send({ tabId }, "Target.setAutoAttach", AUTO_ATTACH);
    } catch (err) {
      log("relisting children failed: Target.setAutoAttach", err);
    }
  }

  async function turn(stage: keyof Toggles, on: boolean): Promise<void> {
    const tab = attachedTab();
    if (on && tab !== null) await relist(tab);
    await (stage === "requests" ? engine.setEnabled(on) : engine.setResponses(on));
  }

  /** Brings the engine in line with the wish, once there is a tab and someone to forward pauses. */
  async function sync(): Promise<void> {
    const tab = attachedTab();
    if (!loaded || uis === 0 || tab === null) return;
    // Runs once per worker lifetime; a no-op after the attach handler's call.
    await engine.recover(tab);
    const now = engine.getState();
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
    const got = await settings.load().catch((err: unknown) => {
      log("loading settings failed", err);
      return { scope: undefined, toggles: undefined };
    });
    if (!touched.scope && isScope(got.scope)) await engine.setScope(got.scope);
    if (!touched.toggles && isToggles(got.toggles)) {
      wanted = { requests: got.toggles.requests, responses: got.toggles.responses };
      for (const l of listeners) l();
    }
    loaded = true;
    await serial(sync);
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
    async attach(tabId) {
      const owned = tabOf(manager.getState());
      if (owned !== null && owned !== tabId) await serial(quiesce);
      await manager.attach(tabId);
    },
    async detach() {
      await serial(quiesce);
      await manager.detach();
    },
    uiConnected() {
      uis++;
      if (uis === 1) void serial(sync);
    },
    uiDisconnected() {
      uis = Math.max(0, uis - 1);
      if (uis > 0) return Promise.resolve();
      want({ ...OFF });
      return serial(async () => {
        await engine.setResponses(false);
        await engine.setEnabled(false);
      });
    },
    getState: (): InterceptState => ({ ...engine.getState(), ...wanted }),
    queue: () => engine.queue(),
    onChange(l) {
      listeners.add(l);
      const off = engine.onChange(l);
      return () => {
        listeners.delete(l);
        off();
      };
    },
    recover: (tabId) => engine.recover(tabId),
    setEnabled(on) {
      want({ ...wanted, requests: on });
      return serial(() => turn("requests", on));
    },
    setResponses(on) {
      want({ ...wanted, responses: on });
      return serial(() => turn("responses", on));
    },
    setScope(scope) {
      touched.scope = true;
      settings.saveScope(scope).catch((err: unknown) => log("saving scope failed", err));
      return engine.setScope(scope);
    },
    forwardAll() {
      want({ ...wanted, requests: false });
      return serial(() => engine.forwardAll());
    },
    releaseAll: () => engine.releaseAll(),
    forward: (id, raw, opts) => engine.forward(id, raw, opts),
    drop: (id) => engine.drop(id),
    forwardMany: (ids) => engine.forwardMany(ids),
    dropMany: (ids) => engine.dropMany(ids),
  };
}
