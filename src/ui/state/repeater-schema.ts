import type { RepeaterResultDto } from "../../shared/dto";
import { isObject, isRepeaterResult } from "../../shared/dto-guard";
import { MAX_RAW_CHARS } from "../../shared/messages";

export const REPEATER_STORAGE_KEY = "darpan.repeater";
export const MAX_REPEATER_TABS = 20;
export const MAX_REPEATER_HISTORY = 20;
export const MAX_TAB_NAME_CHARS = 100;
export const MAX_WARNING_CHARS = 500;
export const MAX_PERSIST_BODY_BYTES = 256 * 1024;
export const PERSIST_DEBOUNCE_MS = 400;

export type RepeaterHistoryEntry = {
  raw: string;
  result: RepeaterResultDto;
};

export type RepeaterTab = {
  id: string;
  name: string;
  raw: string;
  followRedirects: boolean;
  scheme?: "http" | "https";
  handoffNonce?: string;
  warning?: string;
  history: RepeaterHistoryEntry[];
  cursor: number;
};

export type PersistedRepeater = {
  tabs: RepeaterTab[];
  activeTabId: string | null;
  writer?: string;
};

export function clampTabName(name: string): string {
  return name.trim().slice(0, MAX_TAB_NAME_CHARS);
}

export function capTabs(tabs: readonly RepeaterTab[]): RepeaterTab[] {
  if (tabs.length <= MAX_REPEATER_TABS) return [...tabs];
  return tabs.slice(tabs.length - MAX_REPEATER_TABS);
}

export function capHistory(history: readonly RepeaterHistoryEntry[]): RepeaterHistoryEntry[] {
  if (history.length <= MAX_REPEATER_HISTORY) return [...history];
  return history.slice(history.length - MAX_REPEATER_HISTORY);
}

export function capRaw(raw: string): string {
  return raw.length > MAX_RAW_CHARS ? raw.slice(0, MAX_RAW_CHARS) : raw;
}

export function base64ByteLength(b64: string): number {
  const len = b64.length;
  if (len === 0) return 0;
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((len * 3) / 4) - pad;
}

export function sanitizeResultForStorage(result: RepeaterResultDto): RepeaterResultDto {
  const body = result.body;
  if (!body) return result;
  if (body.unavailable !== undefined) {
    return body.base64 === ""
      ? result
      : { ...result, body: { base64: "", unavailable: body.unavailable } };
  }
  if (base64ByteLength(body.base64) > MAX_PERSIST_BODY_BYTES) {
    return {
      ...result,
      body: { base64: "", unavailable: "response body over 256 KB was not persisted" },
    };
  }
  return result;
}

export function sanitizePersisted(
  snapshot: PersistedRepeater,
  writerId: string,
): PersistedRepeater {
  const tabs = capTabs(snapshot.tabs).map((tab) => ({
    ...tab,
    name: clampTabName(tab.name) || "Request",
    raw: capRaw(tab.raw),
    ...(tab.warning !== undefined && { warning: tab.warning.slice(0, MAX_WARNING_CHARS) }),
    history: capHistory(tab.history).map((entry) => ({
      raw: capRaw(entry.raw),
      result: sanitizeResultForStorage(entry.result),
    })),
  }));
  const fixedTabs = tabs.map((tab) => ({
    ...tab,
    cursor:
      tab.history.length === 0 ? -1 : Math.max(0, Math.min(tab.history.length - 1, tab.cursor)),
  }));
  const activeValid =
    snapshot.activeTabId !== null && fixedTabs.some((t) => t.id === snapshot.activeTabId);
  const activeTabId = activeValid ? snapshot.activeTabId : (fixedTabs[0]?.id ?? null);
  return { tabs: fixedTabs, activeTabId, writer: writerId };
}

function parseHistoryEntry(v: unknown): RepeaterHistoryEntry | null {
  if (!isObject(v) || typeof v["raw"] !== "string" || !isRepeaterResult(v["result"])) return null;
  const result = sanitizeResultForStorage(v["result"] as RepeaterResultDto);
  return { raw: capRaw(v["raw"]), result };
}

function parseTab(v: unknown): RepeaterTab | null {
  if (!isObject(v)) return null;
  const id = v["id"];
  const name = v["name"];
  const raw = v["raw"];
  const followRedirects = v["followRedirects"];
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof name !== "string" ||
    typeof raw !== "string" ||
    typeof followRedirects !== "boolean"
  ) {
    return null;
  }
  const rawHistory = Array.isArray(v["history"]) ? v["history"] : [];
  const history = capHistory(
    rawHistory.map(parseHistoryEntry).filter((e): e is RepeaterHistoryEntry => e !== null),
  );
  const rawCursor = v["cursor"];
  let cursor = -1;
  if (history.length > 0) {
    cursor =
      typeof rawCursor === "number" && Number.isInteger(rawCursor)
        ? Math.max(0, Math.min(history.length - 1, rawCursor))
        : history.length - 1;
  }
  const cleanName = clampTabName(name) || "Request";
  const scheme = v["scheme"] === "http" || v["scheme"] === "https" ? v["scheme"] : undefined;
  const handoffNonce =
    typeof v["handoffNonce"] === "string" && v["handoffNonce"].length > 0
      ? v["handoffNonce"]
      : undefined;
  const warning =
    typeof v["warning"] === "string" && v["warning"].length > 0
      ? v["warning"].slice(0, MAX_WARNING_CHARS)
      : undefined;
  return {
    id,
    name: cleanName,
    raw: capRaw(raw),
    followRedirects,
    ...(scheme !== undefined && { scheme }),
    ...(handoffNonce !== undefined && { handoffNonce }),
    ...(warning !== undefined && { warning }),
    history,
    cursor,
  };
}

export function parsePersistedRepeater(v: unknown): PersistedRepeater | null {
  if (!isObject(v) || !Array.isArray(v["tabs"])) return null;
  const tabs = capTabs(v["tabs"].map(parseTab).filter((t): t is RepeaterTab => t !== null));
  const rawActive = v["activeTabId"];
  const hasActive = typeof rawActive === "string" && tabs.some((t) => t.id === rawActive);
  const activeTabId = hasActive ? rawActive : (tabs[0]?.id ?? null);
  const writer = typeof v["writer"] === "string" ? v["writer"] : undefined;
  return { tabs, activeTabId, ...(writer !== undefined && { writer }) };
}
