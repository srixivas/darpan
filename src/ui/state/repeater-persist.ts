import type { RepeaterResultDto, SessionStateDto } from "../../shared/dto";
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

function base64ByteLength(b64: string): number {
  const len = b64.length;
  if (len === 0) return 0;
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((len * 3) / 4) - pad;
}

function sanitizeResultForStorage(result: RepeaterResultDto): RepeaterResultDto {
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

function sanitizePersisted(snapshot: PersistedRepeater, writerId: string): PersistedRepeater {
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

function isSessionReady(s: SessionStateDto, synced: boolean): boolean {
  if (!synced) return false;
  return s.kind !== "attaching";
}

async function isTabIncognito(tabId: number): Promise<boolean> {
  if (typeof chrome === "undefined" || typeof chrome.tabs?.get !== "function") return true;
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab?.incognito !== false;
  } catch {
    return true;
  }
}

async function isIncognitoContext(getSession: () => SessionStateDto): Promise<boolean> {
  if (typeof chrome !== "undefined" && chrome.extension?.inIncognitoContext) return true;
  const s = getSession();
  if (s.kind === "attached" || s.kind === "attaching") return isTabIncognito(s.tabId);
  if (s.kind === "error" && s.tabId !== undefined) return isTabIncognito(s.tabId);
  return false;
}

export type RepeaterPersistenceDeps = {
  writerId: string;
  getSession: () => SessionStateDto;
  isSynced: () => boolean;
  subscribeReady?: (onReady: () => void) => () => void;
  snapshot: () => PersistedRepeater;
  onRemote: (state: PersistedRepeater, keepSelection: boolean) => void;
  onHydrate?: (state: PersistedRepeater) => void;
  debounceMs?: number;
};

export function createRepeaterPersistence(deps: RepeaterPersistenceDeps) {
  const debounceMs = deps.debounceMs ?? PERSIST_DEBOUNCE_MS;
  let initStarted = false;
  let hydrated = false;
  let hydrating = false;
  let recheckQueued = false;
  let stopped = false;
  let incognitoTainted = false;
  let pendingUnverifiedMutation = false;
  let mutatedBeforeHydration = false;
  let sawRemoteChange = false;
  let writing = false;
  let dirty = false;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let hasPendingDebounce = false;
  let storageChangeSeq = 0;
  let pendingTaintChecks: Promise<void> = Promise.resolve();

  function trackMutationTaint(): void {
    if (incognitoTainted) return;
    if (typeof chrome !== "undefined" && chrome.extension?.inIncognitoContext) {
      incognitoTainted = true;
      return;
    }
    const sessionAtMutation = deps.getSession();
    const syncedAtMutation = deps.isSynced();
    if (!isSessionReady(sessionAtMutation, syncedAtMutation)) {
      pendingUnverifiedMutation = true;
    }
    if (
      sessionAtMutation.kind === "attached" ||
      sessionAtMutation.kind === "attaching" ||
      (sessionAtMutation.kind === "error" && sessionAtMutation.tabId !== undefined)
    ) {
      const check = isIncognitoContext(() => sessionAtMutation).then((incog) => {
        if (incog) incognitoTainted = true;
      });
      pendingTaintChecks = pendingTaintChecks.then(
        () => check,
        () => check,
      );
    }
  }

  function recordLocalMutation(): void {
    if (!hydrated) mutatedBeforeHydration = true;
    trackMutationTaint();
  }

  async function flush(): Promise<void> {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return;
    if (incognitoTainted) return;
    if (!initStarted || !hydrated || !isSessionReady(deps.getSession(), deps.isSynced())) {
      dirty = true;
      return;
    }
    if (writing) {
      dirty = true;
      return;
    }
    writing = true;
    try {
      do {
        dirty = false;
        await pendingTaintChecks;
        if (incognitoTainted) break;
        if (!hydrated || !isSessionReady(deps.getSession(), deps.isSynced())) {
          dirty = true;
          break;
        }
        if (await isIncognitoContext(deps.getSession)) {
          incognitoTainted = true;
          break;
        }
        if (incognitoTainted) break;
        const payload = sanitizePersisted(deps.snapshot(), deps.writerId);
        await chrome.storage.local.set({ [REPEATER_STORAGE_KEY]: payload });
      } while (dirty);
    } catch {
      // Storage failures (quota, disabled storage, test env) must never break the UI.
    } finally {
      writing = false;
    }
  }

  function clearDebounce(): void {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
  }

  function schedule(): void {
    clearDebounce();
    hasPendingDebounce = false;
    recordLocalMutation();
    dirty = true;
    void flush();
  }

  function scheduleDebounced(): void {
    recordLocalMutation();
    hasPendingDebounce = true;
    clearDebounce();
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      if (!hasPendingDebounce) return;
      hasPendingDebounce = false;
      dirty = true;
      void flush();
    }, debounceMs);
  }

  function flushPending(): void {
    if (!hasPendingDebounce) return;
    clearDebounce();
    hasPendingDebounce = false;
    dirty = true;
    void flush();
  }

  async function tryHydrateOrFlush(): Promise<void> {
    if (stopped || incognitoTainted) return;
    if (!isSessionReady(deps.getSession(), deps.isSynced())) return;
    if (await isIncognitoContext(deps.getSession)) {
      if (pendingUnverifiedMutation) {
        incognitoTainted = true;
        pendingUnverifiedMutation = false;
      }
      return;
    }
    if (stopped || incognitoTainted) return;
    if (!isSessionReady(deps.getSession(), deps.isSynced())) return;

    if (pendingUnverifiedMutation) {
      pendingUnverifiedMutation = false;
      dirty = true;
    }

    if (!hydrated) {
      if (hydrating) {
        recheckQueued = true;
        return;
      }
      hydrating = true;
      try {
        const stored = await chrome.storage.local.get(REPEATER_STORAGE_KEY);
        if (stopped || incognitoTainted) return;
        if (!isSessionReady(deps.getSession(), deps.isSynced())) return;
        if (await isIncognitoContext(deps.getSession)) {
          if (mutatedBeforeHydration || pendingUnverifiedMutation) {
            incognitoTainted = true;
          }
          return;
        }
        if (stopped || incognitoTainted) return;
        if (!sawRemoteChange) {
          const parsed = parsePersistedRepeater(stored[REPEATER_STORAGE_KEY]);
          if (parsed) {
            if (deps.onHydrate) deps.onHydrate(parsed);
            else if (!mutatedBeforeHydration) deps.onRemote(parsed, false);
          }
        }
        hydrated = true;
      } catch {
        // Ignore storage read failures so Repeater stays usable in-memory.
        if (!stopped && !incognitoTainted) hydrated = true;
      } finally {
        hydrating = false;
        if (recheckQueued) {
          recheckQueued = false;
          void tryHydrateOrFlush();
        }
      }
    }

    if (hydrated && !incognitoTainted && dirty && !hasPendingDebounce) {
      await flush();
    }
  }

  async function init(): Promise<() => void> {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return () => undefined;
    stopped = false;
    initStarted = true;
    sawRemoteChange = false;

    const applyRemote = (parsed: PersistedRepeater) => {
      if (stopped || incognitoTainted) return;
      sawRemoteChange = true;
      if (!hydrated && deps.onHydrate) {
        hydrated = true;
        deps.onHydrate(parsed);
        if (mutatedBeforeHydration) {
          dirty = true;
          void flush();
        }
        return;
      }
      hydrated = true;
      deps.onRemote(parsed, true);
    };

    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      const change = changes[REPEATER_STORAGE_KEY];
      if (area !== "local" || !change) return;
      if (stopped || incognitoTainted) return;
      if (chrome.extension?.inIncognitoContext) return;
      if (!isSessionReady(deps.getSession(), deps.isSynced())) return;
      const parsed = parsePersistedRepeater(change.newValue);
      if (!parsed || parsed.writer === deps.writerId) return;

      const s = deps.getSession();
      if (s.kind === "detached" || (s.kind === "error" && s.tabId === undefined)) {
        applyRemote(parsed);
        return;
      }
      const seq = ++storageChangeSeq;
      void isIncognitoContext(deps.getSession).then((incog) => {
        if (incog || seq !== storageChangeSeq || stopped || incognitoTainted) return;
        if (!isSessionReady(deps.getSession(), deps.isSynced())) return;
        applyRemote(parsed);
      });
    };

    chrome.storage.onChanged.addListener(onStorage);
    const stopReady = deps.subscribeReady?.(() => void tryHydrateOrFlush());

    const onPageHide = (): void => flushPending();
    const onVisibility = (): void => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        flushPending();
      }
    };
    if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }

    await tryHydrateOrFlush();

    return () => {
      stopped = true;
      clearDebounce();
      hasPendingDebounce = false;
      stopReady?.();
      chrome.storage.onChanged.removeListener(onStorage);
      if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }

  return { schedule, scheduleDebounced, flushPending, init };
}
