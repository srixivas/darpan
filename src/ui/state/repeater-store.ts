import { effect, signal } from "@preact/signals";
import { parseCurl } from "../../shared/curl";
import type { RepeaterResultDto } from "../../shared/dto";
import { serializeRequest } from "../../shared/http";
import { MAX_RAW_CHARS, type UiToBg } from "../../shared/messages";
import { online, send, session, synced } from "./bg-client";
import { openSection } from "./nav";
import {
  capHistory,
  capRaw,
  capTabs,
  clampTabName,
  createRepeaterPersistence,
  MAX_WARNING_CHARS,
  type PersistedRepeater,
  type RepeaterTab,
} from "./repeater-persist";

export {
  MAX_PERSIST_BODY_BYTES,
  MAX_REPEATER_HISTORY,
  MAX_REPEATER_TABS,
  MAX_TAB_NAME_CHARS,
  PERSIST_DEBOUNCE_MS,
  REPEATER_STORAGE_KEY,
  type RepeaterHistoryEntry,
  type RepeaterTab,
} from "./repeater-persist";

export const repeaterTabs = signal<RepeaterTab[]>([]);
export const activeRepeaterTabId = signal<string | null>(null);
export const repeaterPendingIds = signal<ReadonlySet<string>>(new Set());

type PendingSend = { tabId: string; raw: string };
type RepeaterSendPayload = Extract<UiToBg, { type: "repeater.send" }> & {
  scheme?: "http" | "https";
};

const pendingSends = new Map<string, PendingSend>();
let seq = 0;
const makeId = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `rep-${Date.now()}-${++seq}`;

function applyRemoteState(parsed: PersistedRepeater, keepSelection: boolean): void {
  repeaterTabs.value = parsed.tabs;
  if (keepSelection && activeRepeaterTabId.value !== null) {
    const stillHere = parsed.tabs.some((t) => t.id === activeRepeaterTabId.value);
    if (stillHere) return;
  }
  activeRepeaterTabId.value = parsed.activeTabId;
}

function mergeHydratedState(parsed: PersistedRepeater): void {
  const local = repeaterTabs.value;
  if (local.length === 0) {
    applyRemoteState(parsed, false);
    return;
  }
  const localIds = new Set(local.map((t) => t.id));
  const localNonces = new Set(
    local.map((t) => t.handoffNonce).filter((n): n is string => n !== undefined),
  );
  const keptRemote = parsed.tabs.filter(
    (t) =>
      !localIds.has(t.id) && (t.handoffNonce === undefined || !localNonces.has(t.handoffNonce)),
  );
  const merged = capTabs([...keptRemote, ...local]);
  repeaterTabs.value = merged;
  const currentActive = activeRepeaterTabId.value;
  if (currentActive !== null && merged.some((t) => t.id === currentActive)) return;
  const remoteActive = parsed.activeTabId;
  activeRepeaterTabId.value =
    remoteActive !== null && merged.some((t) => t.id === remoteActive)
      ? remoteActive
      : (merged[0]?.id ?? null);
}

const persistence = createRepeaterPersistence({
  writerId: makeId(),
  getSession: () => session.value,
  isSynced: () => synced.value,
  subscribeReady: (onReady) => {
    let prevSession = session.peek();
    let prevSynced = synced.peek();
    return effect(() => {
      const curSession = session.value;
      const curSynced = synced.value;
      if (curSession === prevSession && curSynced === prevSynced) return;
      prevSession = curSession;
      prevSynced = curSynced;
      onReady();
    });
  },
  snapshot: () => ({ tabs: repeaterTabs.value, activeTabId: activeRepeaterTabId.value }),
  onRemote: applyRemoteState,
  onHydrate: mergeHydratedState,
});

function syncPendingIds(): void {
  const next = new Set<string>();
  for (const entry of pendingSends.values()) next.add(entry.tabId);
  repeaterPendingIds.value = next;
}

export function activeRepeaterTab(): RepeaterTab | undefined {
  const id = activeRepeaterTabId.value;
  return id === null ? undefined : repeaterTabs.value.find((t) => t.id === id);
}

export function repeaterNameForRequest(method: string, url: string): string {
  let path = url;
  try {
    const u = new URL(url);
    path = u.pathname + u.search;
  } catch {
    // Fall back to the raw string when the URL cannot be parsed.
  }
  return clampTabName(`${method} ${path}`) || "Request";
}

function deriveTabName(raw: string): string {
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? "";
  const match = /^(\S+)\s+(\S+)/.exec(firstLine);
  if (!match) return "Request";
  const [, method = "", target = ""] = match;
  return repeaterNameForRequest(method, target);
}

function inferSchemeFromRaw(raw: string): "http" | "https" | undefined {
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? "";
  const match = /^\S+\s+(\S+)/.exec(firstLine);
  const target = match?.[1] ?? "";
  if (/^http:\/\//i.test(target)) return "http";
  if (/^https:\/\//i.test(target)) return "https";
  return undefined;
}

export type NewTabOptions = {
  name?: string;
  raw?: string;
  followRedirects?: boolean;
  scheme?: "http" | "https";
  handoffNonce?: string;
  warning?: string;
};

export function newTab(opts: NewTabOptions = {}): RepeaterTab {
  const raw = opts.raw ?? "";
  const cleaned = opts.name !== undefined ? clampTabName(opts.name) : "";
  const name = cleaned || (raw.trim() ? deriveTabName(raw) : "Request");
  const scheme = opts.scheme ?? inferSchemeFromRaw(raw);
  const warning = opts.warning?.trim().slice(0, MAX_WARNING_CHARS);
  const tab: RepeaterTab = {
    id: makeId(),
    name,
    raw,
    followRedirects: opts.followRedirects ?? false,
    ...(scheme !== undefined && { scheme }),
    ...(opts.handoffNonce !== undefined && { handoffNonce: opts.handoffNonce }),
    ...(warning !== undefined && warning.length > 0 && { warning }),
    history: [],
    cursor: -1,
  };
  repeaterTabs.value = capTabs([...repeaterTabs.value, tab]);
  activeRepeaterTabId.value = tab.id;
  persistence.schedule();
  return tab;
}

export function duplicateTab(id: string): RepeaterTab | undefined {
  const source = repeaterTabs.value.find((t) => t.id === id);
  if (!source) return undefined;
  return newTab({
    name: `${source.name} (copy)`,
    raw: source.raw,
    followRedirects: source.followRedirects,
    ...(source.scheme !== undefined ? { scheme: source.scheme } : {}),
  });
}

export function closeTab(id: string): void {
  const current = repeaterTabs.value;
  const idx = current.findIndex((t) => t.id === id);
  if (idx < 0) return;

  for (const [sendId, entry] of pendingSends) {
    if (entry.tabId === id) pendingSends.delete(sendId);
  }
  syncPendingIds();

  const next = current.filter((t) => t.id !== id);
  repeaterTabs.value = next;
  if (activeRepeaterTabId.value === id) {
    const replacement = next[idx] ?? next[idx - 1] ?? null;
    activeRepeaterTabId.value = replacement?.id ?? null;
  }
  persistence.schedule();
}

export function renameTab(id: string, name: string): void {
  const clean = clampTabName(name);
  if (!clean) return;
  let changed = false;
  repeaterTabs.value = repeaterTabs.value.map((t) => {
    if (t.id !== id || t.name === clean) return t;
    changed = true;
    return { ...t, name: clean };
  });
  if (changed) persistence.schedule();
}

export function selectTab(id: string): void {
  if (activeRepeaterTabId.value === id) return;
  if (!repeaterTabs.value.some((t) => t.id === id)) return;
  activeRepeaterTabId.value = id;
  persistence.schedule();
}

export function updateRaw(id: string, raw: string): void {
  let changed = false;
  repeaterTabs.value = repeaterTabs.value.map((t) => {
    if (t.id !== id || t.raw === raw) return t;
    changed = true;
    return { ...t, raw };
  });
  if (changed) persistence.scheduleDebounced();
}

export function setFollowRedirects(id: string, follow: boolean): void {
  let changed = false;
  repeaterTabs.value = repeaterTabs.value.map((t) => {
    if (t.id !== id || t.followRedirects === follow) return t;
    changed = true;
    return { ...t, followRedirects: follow };
  });
  if (changed) persistence.schedule();
}

export function dismissTabWarning(id: string): void {
  let changed = false;
  repeaterTabs.value = repeaterTabs.value.map((t) => {
    if (t.id !== id || t.warning === undefined) return t;
    changed = true;
    const next = { ...t };
    delete next.warning;
    return next;
  });
  if (changed) persistence.schedule();
}

function localErrorResult(error: string): RepeaterResultDto {
  return {
    status: 0,
    statusText: "",
    httpVersion: "HTTP/1.1",
    headers: [],
    timings: { sentAt: Date.now(), ms: 0 },
    size: 0,
    warnings: [],
    error,
  };
}

function recordResult(tabId: string, sentRaw: string, result: RepeaterResultDto): void {
  const safeRaw = capRaw(sentRaw);
  let updated = false;
  repeaterTabs.value = repeaterTabs.value.map((t) => {
    if (t.id !== tabId) return t;
    updated = true;
    const history = capHistory([...t.history, { raw: safeRaw, result }]);
    return { ...t, history, cursor: history.length - 1 };
  });
  if (updated) persistence.schedule();
}

export function sendTab(id: string): boolean {
  const tab = repeaterTabs.value.find((t) => t.id === id);
  if (!tab) return false;
  if (repeaterPendingIds.value.has(tab.id)) return false;
  persistence.flushPending();
  if (tab.raw.length > MAX_RAW_CHARS) {
    recordResult(tab.id, tab.raw, localErrorResult("Request is over 10 MB; not sent"));
    return false;
  }
  if (!online.value) {
    recordResult(tab.id, tab.raw, localErrorResult("Not connected to background service worker"));
    return false;
  }
  const sendId = makeId();
  pendingSends.set(sendId, { tabId: tab.id, raw: tab.raw });
  syncPendingIds();
  const payload: RepeaterSendPayload = {
    type: "repeater.send",
    id: sendId,
    raw: tab.raw,
    followRedirects: tab.followRedirects,
    ...(tab.scheme !== undefined && { scheme: tab.scheme }),
  };
  send(payload);
  setTimeout(() => expireSend(sendId), SEND_TIMEOUT_MS);
  return true;
}

export function sendActive(): boolean {
  const tab = activeRepeaterTab();
  return tab ? sendTab(tab.id) : false;
}

/** A send with no answer for this long stops waiting; a late result is then ignored. */
export const SEND_TIMEOUT_MS = 60_000;

function expireSend(sendId: string): void {
  const pending = pendingSends.get(sendId);
  if (!pending) return;
  pendingSends.delete(sendId);
  syncPendingIds();
  recordResult(
    pending.tabId,
    pending.raw,
    localErrorResult("No reply from the background; try again"),
  );
}

export function handleRepeaterResult(sendId: string, result: RepeaterResultDto): void {
  const pending = pendingSends.get(sendId);
  if (!pending) return;
  pendingSends.delete(sendId);
  syncPendingIds();
  recordResult(pending.tabId, pending.raw, result);
}

export function clearPendingRepeaterSends(reason?: string): void {
  if (pendingSends.size === 0) return;
  const entries = [...pendingSends.values()];
  pendingSends.clear();
  syncPendingIds();
  if (reason) {
    for (const entry of entries) recordResult(entry.tabId, entry.raw, localErrorResult(reason));
  }
}

export function stepHistory(id: string, delta: number): void {
  if (delta === 0) return;
  const tab = repeaterTabs.value.find((t) => t.id === id);
  if (!tab || tab.history.length === 0) return;
  const base = tab.cursor < 0 ? tab.history.length - 1 : tab.cursor;
  const next = Math.max(0, Math.min(tab.history.length - 1, base + delta));
  const entry = tab.history[next];
  if (!entry || (next === tab.cursor && tab.raw === entry.raw)) return;
  repeaterTabs.value = repeaterTabs.value.map((t) =>
    t.id === id ? { ...t, cursor: next, raw: entry.raw } : t,
  );
  persistence.schedule();
}

export function sendToRepeater(
  raw: string,
  name?: string,
  opts: { scheme?: "http" | "https"; handoffNonce?: string; warning?: string } = {},
): RepeaterTab {
  if (opts.handoffNonce) {
    const existing = repeaterTabs.value.find((t) => t.handoffNonce === opts.handoffNonce);
    if (existing) {
      activeRepeaterTabId.value = existing.id;
      openSection("Repeater");
      return existing;
    }
  }
  const tab = newTab({
    raw,
    ...(name !== undefined && { name }),
    ...(opts.scheme !== undefined && { scheme: opts.scheme }),
    ...(opts.handoffNonce !== undefined && { handoffNonce: opts.handoffNonce }),
    ...(opts.warning !== undefined && { warning: opts.warning }),
  });
  openSection("Repeater");
  return tab;
}

export function pasteCurlToRepeater(
  cmd: string,
): { ok: true; tab: RepeaterTab } | { ok: false; error: string } {
  const parsed = parseCurl(cmd.trim());
  if (!parsed.ok) return parsed;
  const req = parsed.value;
  const raw = serializeRequest(req);
  if (raw.length > MAX_RAW_CHARS) return { ok: false, error: "Request is over 10 MB" };
  const scheme: "http" | "https" = req.url.startsWith("http://") ? "http" : "https";
  const tab = sendToRepeater(raw, repeaterNameForRequest(req.method, req.url), {
    scheme,
  });
  return { ok: true, tab };
}

export const initRepeaterStore = (): Promise<() => void> => persistence.init();
