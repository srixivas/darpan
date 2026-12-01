import { isUiToBg, PORT_NAME, type BgToUi, type UiToBg } from "../shared/messages";
import { isTrustedUiSender, type SenderLike } from "../shared/trusted-sender";
import type { HistorySummaryDto, IconAction, Surface, UiSettingsDto } from "../shared/dto";
import { toSummary, type Collector } from "./capture/types";
import { toEntryDto, toInterceptDto, toStateDto, toSummaryDto } from "./dto-map";
import { handleInterceptMessage, type InterceptControls } from "./intercept-handlers";
import type { SessionManager } from "./session/manager";

const BATCH_MS = 250;
/** Lets a popup hand over to the side panel without the engine being switched off in between. */
export const RELEASE_GRACE_MS = 1500;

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
  collector: Pick<Collector, "entries" | "get" | "onChange" | "clear">;
  intercept: InterceptControls;
  ui: { get(): UiSettingsDto; setIconAction(mode: IconAction): Promise<void> };
  /** Failures nobody awaits; never gets request contents. */
  log?: (msg: string, err: unknown) => void;
}

/** Owns the UI ports: trust check, request handling, state fan-out and throttled history batches. */
export function createUiPortHub(deps: UiPortHubDeps): { surfaces(): Surface[] } {
  const { manager, collector, intercept } = deps;
  const log = deps.log ?? ((msg, err) => console.warn(`[darpan] ${msg}`, err));
  /** Every trusted port; the surface is known once its `hello` arrives. */
  const ports = new Map<PortLike, Surface | undefined>();
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Map<number, HistorySummaryDto>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let interceptQueued = false;

  /** Forgets a port once, however it went; no surface for the grace period ends interception. */
  function drop(port: PortLike): void {
    if (!ports.delete(port)) return;
    if (ports.size > 0) return;
    releaseTimer = setTimeout(() => {
      releaseTimer = undefined;
      intercept
        .uiDisconnected()
        .catch((err: unknown) => log("intercept cleanup after UI disconnect failed", err));
    }, RELEASE_GRACE_MS);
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

  const interceptDto = () => toInterceptDto(intercept.getState(), intercept.queue());

  const snapshot = (): BgToUi => ({
    type: "snapshot",
    state: toStateDto(manager.getState()),
    entries: collector.entries().map((e) => toSummaryDto(toSummary(e))),
    intercept: interceptDto(),
    ui: deps.ui.get(),
  });

  const reportFailure =
    (port: PortLike) =>
    (err: unknown): void => {
      const message = err instanceof Error ? err.message : String(err);
      post(port, { type: "error", message });
    };

  function flush(): void {
    timer = undefined;
    if (pending.size === 0) return;
    const upserts = [...pending.values()];
    pending.clear();
    broadcast({ type: "history", upserts });
  }

  manager.onState((s) => broadcast({ type: "state", state: toStateDto(s) }));

  // A burst of pauses is one message: the full list is rebuilt once, after the burst.
  intercept.onChange(() => {
    if (interceptQueued || ports.size === 0) return;
    interceptQueued = true;
    queueMicrotask(() => {
      interceptQueued = false;
      if (ports.size === 0) return;
      try {
        broadcast({ type: "intercept.state", ...interceptDto() });
      } catch (err) {
        log("intercept state broadcast failed", err);
        broadcast({ type: "error", message: err instanceof Error ? err.message : String(err) });
      }
    });
  });

  collector.onChange((changed) => {
    for (const e of changed) pending.set(e.id, toSummaryDto(toSummary(e)));
    timer ??= setTimeout(flush, BATCH_MS);
  });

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
        if (ports.has(port)) ports.set(port, msg.surface);
        return;
      case "ui.setIconAction":
        deps.ui
          .setIconAction(msg.mode)
          .then(() => broadcast({ type: "ui.state", ui: deps.ui.get() }))
          .catch(reportFailure(port));
        return;
      case "getSnapshot":
        post(port, snapshot());
        return;
      case "getEntry": {
        const e = collector.get(msg.id);
        post(port, { type: "entry", id: msg.id, entry: e ? toEntryDto(e) : null });
        return;
      }
      case "clearHistory":
        collector.clear();
        pending.clear();
        broadcast(snapshot());
        return;
      case "intercept.set":
      case "intercept.responses":
      case "intercept.scope":
      case "intercept.forward":
      case "intercept.drop":
      case "intercept.forwardMany":
      case "intercept.dropMany":
      case "intercept.forwardAll":
        handleInterceptMessage(intercept, msg, (m) => post(port, m), reportFailure(port));
        return;
    }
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
    ports.set(port, undefined);
    // Within the grace period the binding still counts the previous surface, so nothing to tell it.
    if (releaseTimer === undefined) {
      if (ports.size === 1) intercept.uiConnected();
    } else {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
    }
    port.onMessage.addListener((msg) => {
      if (isUiToBg(msg)) handle(port, msg);
    });
    port.onDisconnect.addListener(() => drop(port));
  });

  return { surfaces: () => [...ports.values()].filter((s): s is Surface => s !== undefined) };
}
