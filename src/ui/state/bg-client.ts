import { signal } from "@preact/signals";
import type { HistoryEntryDto, SessionStateDto } from "../../shared/dto";
import { PORT_NAME, isBgToUi, type BgToUi, type UiToBg } from "../../shared/messages";
import { applySnapshot, applyUpserts, emptyStore } from "./history-store";

export const connection = signal("connecting…");
export const session = signal<SessionStateDto>({ kind: "detached" });
export const history = signal(emptyStore());
/** True once the snapshot for the current connection has been applied. */
export const synced = signal(false);
/** True while the port is open; commands sent while offline would be dropped. */
export const online = signal(false);
export const lastError = signal<string | null>(null);
/** Latest `entry` reply; the detail pane compares its id with the selection. */
export const loadedEntry = signal<{ id: number; entry: HistoryEntryDto | null } | null>(null);

const MAX_BACKOFF_MS = 5000;
let port: chrome.runtime.Port | null = null;
let stopped = true;
let attempt = 0;
/** After a clear, history upserts are stale until the follow-up snapshot arrives. */
let awaitingClear = false;
let timer: ReturnType<typeof setTimeout> | undefined;

export function send(msg: UiToBg): void {
  try {
    port?.postMessage(msg);
  } catch {
    // The disconnect handler schedules a reconnect; the caller re-requests state after it.
  }
}

function onMessage(msg: unknown): void {
  if (!isBgToUi(msg)) return;
  handle(msg);
}

function handle(msg: BgToUi): void {
  switch (msg.type) {
    case "pong":
      attempt = 0;
      connection.value = `connected v${msg.version}`;
      break;
    case "state":
      session.value = msg.state;
      break;
    case "snapshot":
      session.value = msg.state;
      history.value = applySnapshot(history.value, msg.entries, { replace: awaitingClear });
      awaitingClear = false;
      synced.value = true;
      break;
    case "history":
      if (!awaitingClear) history.value = applyUpserts(history.value, msg.upserts);
      break;
    case "entry":
      loadedEntry.value = { id: msg.id, entry: msg.entry };
      break;
    case "error":
      lastError.value = msg.message;
      break;
  }
}

function scheduleReconnect(): void {
  if (stopped) return;
  const delay = Math.min(MAX_BACKOFF_MS, 250 * 2 ** attempt++);
  timer = setTimeout(open, delay);
}

function open(): void {
  let p: chrome.runtime.Port;
  try {
    p = chrome.runtime.connect({ name: PORT_NAME });
  } catch {
    scheduleReconnect();
    return;
  }
  port = p;
  online.value = true;
  awaitingClear = false;
  // A fresh connection starts from an empty store; upserts may arrive before the snapshot reply.
  history.value = emptyStore();
  synced.value = false;
  p.onMessage.addListener(onMessage);
  p.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (port === p) port = null;
    online.value = false;
    connection.value = "disconnected";
    scheduleReconnect();
  });
  send({ type: "ping" });
  send({ type: "getSnapshot" });
}

export function startClient(): () => void {
  stopped = false;
  open();
  return () => {
    stopped = true;
    clearTimeout(timer);
    port?.disconnect();
    port = null;
    online.value = false;
  };
}

export function clearHistory(): void {
  history.value = emptyStore();
  awaitingClear = true;
  send({ type: "clearHistory" });
  send({ type: "getSnapshot" });
}
