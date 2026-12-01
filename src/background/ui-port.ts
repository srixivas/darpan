import { isUiToBg, PORT_NAME, type BgToUi, type UiToBg } from "../shared/messages";
import { isTrustedUiSender, type SenderLike } from "../shared/trusted-sender";
import type { ForwardResultDto, HistorySummaryDto } from "../shared/dto";
import { toSummary, type Collector } from "./capture/types";
import { toEntryDto, toInterceptDto, toStateDto, toSummaryDto } from "./dto-map";
import type { InterceptBinding } from "./intercept-binding";
import type { SessionManager } from "./session/manager";

const BATCH_MS = 250;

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
  intercept: Pick<
    InterceptBinding,
    | "getState"
    | "queue"
    | "onChange"
    | "setEnabled"
    | "setResponses"
    | "setScope"
    | "forward"
    | "drop"
    | "forwardMany"
    | "dropMany"
    | "forwardAll"
    | "uiConnected"
    | "uiDisconnected"
  >;
}

type InterceptMsg = Extract<UiToBg, { type: `intercept.${string}` }>;

/** Owns the UI ports: trust check, request handling, state fan-out and throttled history batches. */
export function createUiPortHub(deps: UiPortHubDeps): void {
  const { manager, collector, intercept } = deps;
  const ports = new Set<PortLike>();
  const pending = new Map<number, HistorySummaryDto>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let interceptQueued = false;

  /** Forgets a port once, however it went; the last one going ends interception. */
  function drop(port: PortLike): void {
    if (!ports.delete(port)) return;
    intercept.uiDisconnected().catch(() => undefined);
    if (ports.size > 0) return;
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
    for (const p of [...ports]) post(p, msg);
  };

  const interceptDto = () => toInterceptDto(intercept.getState(), intercept.queue());

  const snapshot = (): BgToUi => ({
    type: "snapshot",
    state: toStateDto(manager.getState()),
    entries: collector.entries().map((e) => toSummaryDto(toSummary(e))),
    intercept: interceptDto(),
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
      if (ports.size > 0) broadcast({ type: "intercept.state", ...interceptDto() });
    });
  });

  function handleIntercept(port: PortLike, msg: InterceptMsg): void {
    const fail = reportFailure(port);
    const reply = (result: ForwardResultDto): void =>
      post(port, { type: "intercept.result", result });
    const replyAll = (results: ForwardResultDto[]): void => results.forEach(reply);
    switch (msg.type) {
      case "intercept.set":
        intercept.setEnabled(msg.requests).catch(fail);
        return;
      case "intercept.responses":
        intercept.setResponses(msg.enabled).catch(fail);
        return;
      case "intercept.scope":
        intercept.setScope(msg.scope).catch(fail);
        return;
      case "intercept.forward": {
        const opts =
          msg.interceptResponse === undefined ? {} : { interceptResponse: msg.interceptResponse };
        intercept.forward(msg.id, msg.raw, opts).then(reply, fail);
        return;
      }
      case "intercept.drop":
        intercept.drop(msg.id).then(reply, fail);
        return;
      case "intercept.forwardMany":
        intercept.forwardMany(msg.ids).then(replyAll, fail);
        return;
      case "intercept.dropMany":
        intercept.dropMany(msg.ids).then(replyAll, fail);
        return;
      case "intercept.forwardAll":
        intercept.forwardAll().catch(fail);
        return;
    }
  }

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
        handleIntercept(port, msg);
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
    ports.add(port);
    intercept.uiConnected();
    port.onMessage.addListener((msg) => {
      if (isUiToBg(msg)) handle(port, msg);
    });
    port.onDisconnect.addListener(() => drop(port));
  });
}
