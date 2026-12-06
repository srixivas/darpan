import { isLazyBodyReason } from "../shared/lazy-body";
import { isUiToBg, PORT_NAME, type BgToUi, type UiToBg } from "../shared/messages";
import { isTrustedUiSender, type SenderLike } from "../shared/trusted-sender";
import type { HistorySummaryDto, IconAction, Surface, UiSettingsDto } from "../shared/dto";
import { toSummary, type Collector } from "./capture/types";
import { toEntryDto, toStateDto, toSummaryDto } from "./dto-map";
import type { InterceptBinding } from "./intercept-binding";
import { handleInterceptMessage, type InterceptControls } from "./intercept-handlers";
import { createQueueSync } from "./queue-sync";
import type { PluginHost } from "./plugins/host";
import type { RepeaterEngine } from "./repeater/types";
import type { SessionManager } from "./session/manager";

const BATCH_MS = 250;
/** Intercept state goes out at most this often: a flood of pauses is one message per window. */
export const INTERCEPT_BATCH_MS = 100;
/**
 * Lets a popup hand over to the side panel (or a page reload reconnect) without the engine being
 * switched off in between.
 */
export const RELEASE_GRACE_MS = 3000;
/** A dashboard tab without a live port may be frozen or mid-reconnect: wait this many extra graces. */
const DASHBOARD_EXTRA_GRACES = 2;
/** The popup lists this many recent requests; it never needs the other thousands. */
export const POPUP_HISTORY_ROWS = 20;

export interface PortLike {
  name: string;
  sender?: SenderLike;
  postMessage(msg: BgToUi): void;
  disconnect(): void;
  onMessage: { addListener(l: (msg: unknown) => void): void };
  onDisconnect: { addListener(l: () => void): void };
}

export interface UiPortHubDeps {
  ports: { onConnect(l: (port: PortLike) => void): void };
  extensionId: string;
  uiBaseUrl: string;
  version(): string;
  manager: Pick<SessionManager, "attach" | "detach" | "getState" | "onState">;
  collector: Pick<Collector, "entries" | "get" | "onChange" | "clear" | "loadBody">;
  intercept: InterceptControls & Pick<InterceptBinding, "dismissNotice">;
  repeater: Pick<RepeaterEngine, "send">;
  ui: {
    get(): UiSettingsDto;
    /**
     * Settles once `get()` reflects storage. A restarted worker starts unacknowledged, so a snapshot
     * sent earlier would re-open the acknowledgement prompt for a user who already accepted.
     */
    whenReady?(): Promise<void>;
    setIconAction(mode: IconAction): Promise<void>;
    acceptResponsibleUse(version: number): Promise<void>;
  };
  /** Whether a dashboard tab is open, to wait longer for its port before releasing pauses. */
  dashboardOpen?: () => Promise<boolean>;
  /** Failures nobody awaits; never gets request contents. */
  log?: (msg: string, err: unknown) => void;
  /** Optional plugin host for surfacing plugin errors to UI state. */
  plugins?: Pick<PluginHost, "errors" | "dismissErrors" | "onErrors">;
}

/** Owns the UI ports: trust check, request handling, state fan-out and throttled history batches. */
export function createUiPortHub(deps: UiPortHubDeps): void {
  const { manager, collector, intercept, repeater } = deps;
  const log = deps.log ?? ((msg, err) => console.warn(`[darpan] ${msg}`, err));
  /** Every trusted port. */
  const ports = new Set<PortLike>();
  const surfaces = new Map<PortLike, Surface>();
  const queueSync = createQueueSync<PortLike>(intercept);
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  // From the last surface leaving until interception is released or a surface returns.
  let releasing = false;
  // Bumped whenever a surface connects, so a release decision made before it is not acted on.
  let connections = 0;
  const pending = new Map<number, HistorySummaryDto>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let interceptTimer: ReturnType<typeof setTimeout> | undefined;
  let interceptDirty = false;

  function release(): void {
    releasing = false;
    intercept
      .uiDisconnected()
      .catch((err: unknown) => log("intercept cleanup after UI disconnect failed", err));
  }

  /** Ends interception after the grace, unless a surface came back or a dashboard may still. */
  function armRelease(extraGraces: number): void {
    releasing = true;
    const seen = connections;
    releaseTimer = setTimeout(() => {
      releaseTimer = undefined;
      const lookup = deps.dashboardOpen;
      if (extraGraces <= 0 || !lookup) return release();
      // Only the tab's existence is known here, not that its page runs: the extra wait is bounded.
      lookup().then(
        (open) => {
          if (seen !== connections) return;
          if (open) armRelease(extraGraces - 1);
          else release();
        },
        () => seen === connections && release(),
      );
    }, RELEASE_GRACE_MS);
  }

  /** Forgets a port once, however it went; no surface for the grace period ends interception. */
  function drop(port: PortLike): void {
    if (!ports.delete(port)) return;
    surfaces.delete(port);
    queueSync.forget(port);
    // Its unsent edits stay marked for the grace period, so a surface reconnecting or switching
    // keeps the others from forwarding the original unwarned.
    setTimeout(() => intercept.forgetDrafts(port), RELEASE_GRACE_MS);
    if (ports.size > 0) return;
    armRelease(deps.dashboardOpen ? DASHBOARD_EXTRA_GRACES : 0);
    clearTimeout(timer);
    timer = undefined;
    pending.clear();
  }

  function post(port: PortLike, msg: BgToUi): void {
    try {
      port.postMessage(msg);
    } catch {
      // The page went away without a disconnect event yet.
      drop(port);
    }
  }

  const broadcast = (msg: BgToUi): void => {
    for (const p of [...ports.keys()]) post(p, msg);
  };

  const snapshot = (port: PortLike): BgToUi => {
    const all = collector.entries();
    const shown = surfaces.get(port) === "popup" ? all.slice(-POPUP_HISTORY_ROWS) : all;
    const pluginErrs = deps.plugins?.errors();
    return {
      type: "snapshot",
      state: toStateDto(manager.getState()),
      entries: shown.map((e) => toSummaryDto(toSummary(e))),
      intercept: queueSync.snapshot(port),
      ui: deps.ui.get(),
      ...(pluginErrs && pluginErrs.length > 0 && { pluginErrors: [...pluginErrs] }),
    };
  };

  const failedIds = (msg: { type: string; id?: string; ids?: string[] }): string[] | undefined =>
    msg.ids ??
    (msg.type === "intercept.forward" || msg.type === "intercept.drop"
      ? [msg.id as string]
      : undefined);

  const reportFailure =
    (port: PortLike, ids?: string[]) =>
    (err: unknown): void => {
      const message = err instanceof Error ? err.message : String(err);
      post(port, { type: "error", message, ...(ids !== undefined && { ids }) });
    };

  function flush(): void {
    timer = undefined;
    if (pending.size === 0) return;
    const upserts = [...pending.values()];
    pending.clear();
    broadcast({ type: "history", upserts });
  }

  manager.onState((s) => broadcast({ type: "state", state: toStateDto(s) }));

  function broadcastIntercept(): void {
    if (ports.size === 0) return;
    try {
      queueSync.flush(post);
    } catch (err) {
      log("intercept state broadcast failed", err);
      broadcast({ type: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Ends a window: changes made during it go out as one message, which opens the next window. */
  function windowEnd(): void {
    interceptTimer = undefined;
    if (!interceptDirty) return;
    interceptDirty = false;
    broadcastIntercept();
    interceptTimer = setTimeout(windowEnd, INTERCEPT_BATCH_MS);
  }

  // The full list is rebuilt at most once per window, however many pauses arrive. The first change
  // after a quiet period still goes out at once (after the current task's synchronous burst), so
  // a toggle's echo isn't delayed behind a timer.
  intercept.onChange(() => {
    if (ports.size === 0) return;
    if (interceptTimer !== undefined) {
      interceptDirty = true;
      return;
    }
    interceptTimer = setTimeout(windowEnd, INTERCEPT_BATCH_MS);
    interceptDirty = true;
    queueMicrotask(() => {
      if (!interceptDirty) return;
      interceptDirty = false;
      broadcastIntercept();
    });
  });

  collector.onChange((changed) => {
    for (const e of changed) pending.set(e.id, toSummaryDto(toSummary(e)));
    timer ??= setTimeout(flush, BATCH_MS);
  });

  /** The entry now; once more with its body when it had to be fetched again. */
  function sendEntry(port: PortLike, id: number): void {
    const e = collector.get(id);
    post(port, { type: "entry", id, entry: e ? toEntryDto(e) : null });
    if (!e || !isLazyBodyReason(e.response?.body?.unavailable)) return;
    collector.loadBody(id).then(
      () => {
        const next = collector.get(id);
        if (next && next.response?.body !== e.response?.body && ports.has(port)) {
          post(port, { type: "entry", id, entry: toEntryDto(next) });
        }
      },
      (err: unknown) => log("loading an evicted body failed", err),
    );
  }

  function handle(port: PortLike, msg: UiToBg): void {
    switch (msg.type) {
      case "ping":
        post(port, { type: "pong", version: deps.version() });
        return;
      case "attach":
        manager.attach(msg.tabId).catch(reportFailure(port));
        return;
      case "detach":
        manager.detach().catch(reportFailure(port));
        return;
      case "hello":
        surfaces.set(port, msg.surface);
        queueSync.setSurface(port, msg.surface);
        return;
      case "ui.setIconAction":
        deps.ui
          .setIconAction(msg.mode)
          .catch(reportFailure(port))
          // Even a failed save may have changed the mode, so every surface re-reads it.
          .finally(() => broadcast({ type: "ui.state", ui: deps.ui.get() }));
        return;
      case "ui.ackResponsibleUse":
        deps.ui
          .acceptResponsibleUse(msg.version)
          .then(() => broadcast({ type: "ui.state", ui: deps.ui.get() }), reportFailure(port));
        return;
      case "getSnapshot": {
        const ready = deps.ui.whenReady?.();
        if (ready) void ready.then(() => post(port, snapshot(port)));
        else post(port, snapshot(port));
        return;
      }
      case "getEntry":
        sendEntry(port, msg.id);
        return;
      case "history.loadBody":
        collector.loadBody(msg.id, { force: true }).then(
          () => {
            const next = collector.get(msg.id);
            if (ports.has(port))
              post(port, { type: "entry", id: msg.id, entry: next ? toEntryDto(next) : null });
          },
          (err: unknown) => log("loading a body on request failed", err),
        );
        return;
      case "notice.dismiss":
        intercept.dismissNotice();
        return;
      case "plugins.dismissErrors":
        deps.plugins?.dismissErrors();
        return;
      case "clearHistory":
        collector.clear();
        pending.clear();
        broadcast({ type: "history.cleared" });
        return;
      case "intercept.getRaw":
        try {
          post(port, { type: "intercept.raw", id: msg.id, text: queueSync.rawText(msg.id) });
        } catch (err) {
          reportFailure(port)(err);
        }
        return;
      case "intercept.resync":
        post(port, { type: "intercept.state", ...queueSync.snapshot(port) });
        return;
      case "intercept.set":
      case "intercept.responses":
      case "intercept.scope":
      case "intercept.forward":
      case "intercept.drop":
      case "intercept.loadBody":
      case "intercept.forwardMany":
      case "intercept.dropMany":
      case "intercept.forwardAll":
      case "intercept.dismissResumeBanner":
      case "intercept.draft":
        handleInterceptMessage(
          intercept,
          msg,
          port,
          (m) => post(port, m),
          // Name the items so only their rows come back in the UI.
          reportFailure(port, failedIds(msg)),
        );
        return;
      case "repeater.send":
        repeater
          .send(msg.raw, {
            followRedirects: msg.followRedirects,
            ...(msg.scheme !== undefined && { scheme: msg.scheme }),
          })
          .then(
            (result) => {
              if (ports.has(port)) post(port, { type: "repeater.result", id: msg.id, result });
            },
            (err: unknown) => {
              reportFailure(port)(err);
              if (!ports.has(port)) return;
              const error = err instanceof Error ? err.message : String(err);
              post(port, {
                type: "repeater.result",
                id: msg.id,
                result: {
                  status: 0,
                  statusText: "",
                  httpVersion: "",
                  headers: [],
                  timings: { sentAt: Date.now(), ms: 0 },
                  size: 0,
                  warnings: [],
                  error,
                },
              });
            },
          );
        return;
    }
  }

  const { plugins } = deps;
  if (plugins) {
    plugins.onErrors(() => {
      broadcast({ type: "plugins.errors", errors: [...plugins.errors()] });
    });
  }

  deps.ports.onConnect((port) => {
    const trusted =
      port.name === PORT_NAME &&
      port.sender !== undefined &&
      isTrustedUiSender(port.sender, deps.extensionId, deps.uiBaseUrl);
    if (!trusted) {
      port.disconnect();
      return;
    }
    ports.add(port);
    connections++;
    queueSync.add(port);
    // Within the grace period the binding still counts the previous surface, so nothing to tell it.
    if (releasing) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
      releasing = false;
    } else if (ports.size === 1) {
      intercept.uiConnected();
    }
    port.onMessage.addListener((msg) => {
      if (isUiToBg(msg)) handle(port, msg);
    });
    port.onDisconnect.addListener(() => drop(port));
  });
}
