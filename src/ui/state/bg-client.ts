import { batch, signal } from "@preact/signals";
import type {
  HistoryEntryDto,
  IconAction,
  SessionStateDto,
  Surface,
  UiSettingsDto,
} from "../../shared/dto";
import { PORT_NAME, isBgToUi, type BgToUi, type UiToBg } from "../../shared/messages";
import { CURRENT_ACK_VERSION } from "../../shared/responsible-use/ack";
import { acceptResult, onInflightTimeout, rollbackInflight } from "./inflight-actions";
import { applyQueueDelta, applyQueueState, resetQueueVersion } from "./intercept-state";
import { acceptRaw, forgetRequest, resetRaw } from "./raw-cache";
import { emitHistoryChange } from "./history-events";
import { applySnapshot, applyUpserts, emptyStore, evictedIds } from "./history-store";
import { clearPendingRepeaterSends, handleRepeaterResult } from "./repeater-store";
import { setBgPluginErrors } from "../plugins";

export const connection = signal("connecting…");
export const session = signal<SessionStateDto>({ kind: "detached" });
export const history = signal(emptyStore());
/** True once the snapshot for the current connection has been applied. */
export const synced = signal(false);
/** True while the port is open; commands sent while offline would be dropped. */
export const online = signal(false);
export const uiSettings = signal<UiSettingsDto>({
  iconAction: "popup",
  responsibleUseAcked: false,
});
export const responsibleUsePromptOpen = signal(false);
export const lastError = signal<string | null>(null);
/** Latest `entry` reply; the detail pane compares its id with the selection. */
export const loadedEntry = signal<{ id: number; entry: HistoryEntryDto | null } | null>(null);

const MAX_BACKOFF_MS = 5000;
let port: chrome.runtime.Port | null = null;
let stopped = true;
let surface: Surface = "dashboard";
let attempt = 0;
/** A resync was asked for; deltas are ignored until its answer arrives. */
let resyncing = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const pendingEntryFetches = new Map<number, Set<(entry: HistoryEntryDto | null) => void>>();

/** False when nothing was sent (no port, or it died): the caller must not claim the action. */
export function send(msg: UiToBg): boolean {
  if (!port) return false;
  try {
    port.postMessage(msg);
    return true;
  } catch {
    // The disconnect handler schedules a reconnect; the caller re-requests state after it.
    return false;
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
      batch(() => {
        session.value = msg.state;
        history.value = applySnapshot(msg.entries);
        synced.value = true;
        if (msg.intercept) applyQueueState(msg.intercept.v, msg.intercept, true);
        if (msg.ui) {
          uiSettings.value = msg.ui;
          if (!msg.ui.responsibleUseAcked) responsibleUsePromptOpen.value = true;
        }
        setBgPluginErrors(msg.pluginErrors ?? []);
      });
      emitHistoryChange({ kind: "reset" });
      resyncing = false;
      break;
    case "history.cleared":
      history.value = emptyStore();
      emitHistoryChange({ kind: "reset" });
      break;
    case "ui.state":
      uiSettings.value = msg.ui;
      if (msg.ui.responsibleUseAcked) responsibleUsePromptOpen.value = false;
      break;
    case "plugins.errors":
      setBgPluginErrors(msg.errors);
      break;
    case "history":
      {
        const before = history.value;
        history.value = applyUpserts(before, msg.upserts);
        const { byId } = history.value;
        // Rows inserted and trimmed in one batch never reach the store; listeners must forget them too.
        const evicted = evictedIds(before, history.value);
        for (const u of msg.upserts) if (!byId.has(u.id)) evicted.push(u.id);
        emitHistoryChange({ kind: "upserts", upserts: msg.upserts, evicted });
      }
      break;
    case "entry":
      loadedEntry.value = { id: msg.id, entry: msg.entry };
      {
        const waiters = pendingEntryFetches.get(msg.id);
        if (waiters) {
          pendingEntryFetches.delete(msg.id);
          for (const resolve of waiters) resolve(msg.entry);
        }
      }
      break;
    case "intercept.state":
      applyQueueState(msg.v, msg);
      resyncing = false;
      break;
    case "intercept.delta":
      if (resyncing) break;
      if (applyQueueDelta(msg.v, msg) === "gap") {
        // A version was missed: nothing after it can be trusted until the whole queue is back.
        resyncing = true;
        resetRaw();
        send({ type: "intercept.resync" });
      }
      break;
    case "intercept.raw":
      acceptRaw(msg.id, msg.text);
      break;
    case "intercept.result":
      acceptResult(msg.result);
      break;
    case "repeater.result":
      handleRepeaterResult(msg.id, msg.result);
      break;
    case "error":
      forgetRequest();
      // Only an error about specific items puts their rows back; others are about something else.
      if (msg.ids !== undefined) rollbackInflight(msg.message, msg.ids);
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
  // A fresh connection starts from an empty store; upserts may arrive before the snapshot reply.
  history.value = emptyStore();
  emitHistoryChange({ kind: "reset" });
  synced.value = false;
  resyncing = false;
  resetQueueVersion();
  resetRaw();
  p.onMessage.addListener(onMessage);
  p.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    // A port replaced by a restart may report its disconnect late; the newer one is still live.
    if (port !== p) return;
    port = null;
    online.value = false;
    connection.value = "disconnected";
    clearPendingRepeaterSends("Background connection lost");
    scheduleReconnect();
  });
  send({ type: "hello", surface });
  send({ type: "ping" });
  send({ type: "getSnapshot" });
}

export function startClient(which: Surface = "dashboard"): () => void {
  stopped = false;
  surface = which;
  open();
  return () => {
    stopped = true;
    clearTimeout(timer);
    port?.disconnect();
    port = null;
    online.value = false;
    clearPendingRepeaterSends();
  };
}

// A forward with no answer is checked against the background's own queue, not assumed lost.
onInflightTimeout(() => send({ type: "intercept.resync" }));

export function dismissError(): void {
  lastError.value = null;
}

export function clearHistory(): void {
  history.value = emptyStore();
  emitHistoryChange({ kind: "reset" });
  // The hub tells every connected page.
  send({ type: "clearHistory" });
}

export function setIconAction(mode: IconAction): void {
  send({ type: "ui.setIconAction", mode });
}

export function acceptResponsibleUse(): void {
  send({ type: "ui.ackResponsibleUse", version: CURRENT_ACK_VERSION });
}

export function declineResponsibleUse(): void {
  responsibleUsePromptOpen.value = false;
}

export function requestAttach(tabId: number): void {
  if (!uiSettings.value.responsibleUseAcked) {
    responsibleUsePromptOpen.value = true;
    return;
  }
  send({ type: "attach", tabId });
}

/** Requests a full History entry on demand; resolves null if offline or timed out. */
export function fetchEntry(id: number, timeoutMs = 3000): Promise<HistoryEntryDto | null> {
  if (loadedEntry.value?.id === id && loadedEntry.value.entry) {
    return Promise.resolve(loadedEntry.value.entry);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (entry: HistoryEntryDto | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timerId);
      pendingEntryFetches.get(id)?.delete(finish);
      resolve(entry);
    };
    const timerId = setTimeout(() => finish(null), timeoutMs);
    let set = pendingEntryFetches.get(id);
    if (!set) {
      set = new Set();
      pendingEntryFetches.set(id, set);
    }
    set.add(finish);
    if (!send({ type: "getEntry", id })) {
      finish(null);
    }
  });
}
