import type { ResponseMode } from "../shared/dto";
import { seedScopeForOrigin } from "../shared/filter/scope";
import { createWish, type InterceptSettings } from "./intercept-settings";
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
  /** Normalizes request interception to off on browser startup while offering a resume banner. */
  onBrowserStartup(): Promise<void>;
  /** Attach/detach for the UI: interception is released and switched off first. */
  attach(tabId: number): Promise<void>;
  detach(): Promise<void>;
  uiConnected(): void;
  /**
   * The last UI going away turns the engine off (releasing every pause: nobody is left to forward
   * one) but keeps the wish, so reopening Darpan resumes interception.
   */
  uiDisconnected(): Promise<void>;
  /** Clears the notice that interception was paused while no window was open. */
  dismissNotice(): void;
  /** Clears the one-time "Resume interception?" banner after a browser restart. */
  dismissResumeBanner(): void;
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
  // Counts the user's toggles, so a snapshot taken after one always outranks one taken before.
  let wishSeq = 0;
  let relistTab: number | null = null;
  let notice: string | undefined;
  const noticeListeners = new Set<() => void>();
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

  /** Frees the user's queued requests at once, ahead of the lifecycle lock a slow step may hold. */
  function releaseQueuedRequests(): void {
    engine.stopQueuing();
    const ids = engine.queue().flatMap((i) => (i.stage === "request" ? [i.id] : []));
    if (ids.length > 0) void engine.forwardMany(ids);
  }

  async function turnRequests(on: boolean): Promise<void> {
    const tab = attachedTab();
    const relisted = on && tab !== null && (await relist(tab));
    await engine.setEnabled(on);
    // Relisted children are set up as their attachedToTarget events arrive. One handled before
    // the stage was on got no Fetch.enable extra, and one recorded after the enable read the
    // session list was missed by it; a second apply reaches every child recorded by now.
    if (relisted) await engine.setEnabled(on);
  }

  async function turnResponses(mode: ResponseMode): Promise<void> {
    const on = mode === "all";
    const tab = attachedTab();
    const relisted = on && tab !== null && (await relist(tab));
    await engine.setResponses(on, mode);
    if (relisted) await engine.setResponses(on, mode);
  }

  /**
   * The engine's state with the user's wish laid over it. While requests can be enforced the
   * engine is the truth: a wish it has not reached yet shows as enabling/disabling, never as done.
   * Without a tab or a UI nothing is enforced and the wish is all there is to show.
   */
  function withWish(e: InterceptState): InterceptState {
    const w = wish.get();
    const enforced = loaded && uis > 0 && attachedTab() !== null;
    const seq = e.seq + wishSeq;
    const withNotice = notice === undefined ? e : { ...e, notice };
    const shown = wish.resumeBanner() ? { ...withNotice, resumeBanner: true } : withNotice;
    if (!enforced) {
      return { ...shown, ...w, requestsPhase: w.requests ? "on" : "off", seq };
    }
    const engineWants = e.requestsPhase === "on" || e.requestsPhase === "enabling";
    // A failed enable keeps the wish (a later attach retries it) but is shown as it is: off.
    const failed = e.requestsPhase === "off" && e.requestsError !== undefined;
    const phase =
      failed || w.requests === engineWants
        ? e.requestsPhase
        : w.requests
          ? "enabling"
          : "disabling";
    return {
      ...shown,
      responses: w.responses,
      responseMode: w.responseMode,
      requests: phase === "on" || phase === "disabling",
      requestsPhase: phase,
      seq,
    };
  }

  /** Brings the engine in line with the wish, once there is a tab and someone to forward pauses. */
  async function sync(): Promise<void> {
    const tab = attachedTab();
    if (!loaded || uis === 0 || tab === null) return;
    // Runs once per worker lifetime; a no-op after the attach handler's call.
    await engine.recover(tab);
    const now = engine.getState();
    const wanted = wish.get();
    if (wanted.requests || now.requestsPhase !== "off") await turnRequests(wanted.requests);
    if (wanted.responseMode !== "off" || now.responseMode !== "off") {
      await turnResponses(wanted.responseMode);
    }
  }

  /** Nothing may pause between here and the debugger going away (stuck reads, P3b Q7). */
  async function quiesce(): Promise<void> {
    const now = engine.getState();
    if (now.responseMode === "all") await engine.setResponses(false, "marked");
    if (now.requestsPhase !== "off") await engine.setEnabled(false);
    await engine.releaseAll();
  }

  async function maybeSeedScope(): Promise<void> {
    if (!loaded || wish.hasStoredScope()) return;
    const s = manager.getState();
    if (s.kind !== "attached") return;
    const seeded = seedScopeForOrigin(s.url);
    if (!seeded) return;
    wish.saveScope(seeded);
    await engine.setScope(seeded);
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
        await maybeSeedScope();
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
    await serial(async () => {
      await maybeSeedScope();
      await sync();
    });
  }

  const plural = (n: number): string => `${n} request${n === 1 ? " was" : "s were"}`;

  function setNotice(text: string | undefined): void {
    notice = text;
    wishSeq++;
    for (const l of noticeListeners) l();
  }

  async function engineOff(): Promise<void> {
    const queued = engine.queue().length;
    const w = wish.get();
    if (queued > 0 || w.requests || w.responseMode === "all") {
      // The wish stays, so reopening Darpan resumes interception; the user is told why it stopped.
      setNotice(
        queued > 0
          ? `Interception paused while no Darpan window was open; ${plural(queued)} released.`
          : "Interception paused while no Darpan window was open.",
      );
    }
    await engine.setResponses(false, "off");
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
    dismissNotice() {
      if (notice !== undefined) setNotice(undefined);
    },
    dismissResumeBanner() {
      if (!wish.resumeBanner()) return;
      wishSeq++;
      wish.dismissResumeBanner();
    },
    onBrowserStartup() {
      wishSeq++;
      wish.onBrowserStartup();
      return serial(sync);
    },
    getState: (): InterceptState => withWish(engine.getState()),
    queue: () => engine.queue(),
    onChange(l) {
      const offWish = wish.onChange(l);
      const offEngine = engine.onChange(l);
      noticeListeners.add(l);
      return () => {
        offWish();
        offEngine();
        noticeListeners.delete(l);
      };
    },
    recover: (tabId) => engine.recover(tabId),
    setEnabled(on) {
      if (!on) releaseQueuedRequests();
      wishSeq++;
      wish.set({ ...wish.get(), requests: on });
      // The user is steering interception again, so the old notice is stale.
      if (notice !== undefined) setNotice(undefined);
      return serial(() => turnRequests(on));
    },
    setResponses(on, mode) {
      const resolved = mode ?? (on ? "all" : "off");
      wishSeq++;
      wish.set({ ...wish.get(), responses: resolved === "all", responseMode: resolved });
      return serial(() => turnResponses(resolved));
    },
    setScope(scope) {
      wish.saveScope(scope);
      return engine.setScope(scope);
    },
    forwardAll() {
      releaseQueuedRequests();
      wishSeq++;
      wish.set({ ...wish.get(), requests: false });
      return serial(() => engine.forwardAll());
    },
    stopQueuing: () => engine.stopQueuing(),
    releaseAll: () => engine.releaseAll(),
    forward: (id, raw, opts) => engine.forward(id, raw, opts),
    drop: (id) => engine.drop(id),
    loadBody: (id) => engine.loadBody(id),
    forwardMany: (ids) => engine.forwardMany(ids),
    dropMany: (ids) => engine.dropMany(ids),
    setDraft: (id, owner, edited) => engine.setDraft(id, owner, edited),
    hasDraft: (id, excluding) => engine.hasDraft(id, excluding),
    forgetDrafts: (owner) => engine.forgetDrafts(owner),
  };
}
