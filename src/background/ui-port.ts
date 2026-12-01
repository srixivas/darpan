import { isUiToBg, PORT_NAME, type BgToUi, type UiToBg } from "../shared/messages";
import { isTrustedUiSender, type SenderLike } from "../shared/trusted-sender";
import type { HistorySummaryDto } from "../shared/dto";
import { toSummary, type Collector } from "./capture/types";
import { toEntryDto, toStateDto, toSummaryDto } from "./dto-map";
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
}

/** Owns the UI ports: trust check, request handling, state fan-out and throttled history batches. */
export function createUiPortHub(deps: UiPortHubDeps): void {
  const { manager, collector } = deps;
  const ports = new Set<PortLike>();
  const pending = new Map<number, HistorySummaryDto>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function post(port: PortLike, msg: BgToUi): void {
    try {
      port.postMessage(msg);
    } catch {
      // The page went away without a disconnect event yet.
      ports.delete(port);
    }
  }

  const broadcast = (msg: BgToUi): void => {
    for (const p of [...ports]) post(p, msg);
  };

  const snapshot = (): BgToUi => ({
    type: "snapshot",
    state: toStateDto(manager.getState()),
    entries: collector.entries().map((e) => toSummaryDto(toSummary(e))),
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
    port.onMessage.addListener((msg) => {
      if (isUiToBg(msg)) handle(port, msg);
    });
    port.onDisconnect.addListener(() => {
      ports.delete(port);
      if (ports.size > 0) return;
      clearTimeout(timer);
      timer = undefined;
      pending.clear();
    });
  });
}
