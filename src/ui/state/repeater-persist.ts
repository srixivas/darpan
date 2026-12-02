import type { SessionStateDto } from "../../shared/dto";
import {
  PERSIST_DEBOUNCE_MS,
  REPEATER_STORAGE_KEY,
  parsePersistedRepeater,
  sanitizePersisted,
  type PersistedRepeater,
} from "./repeater-schema";

export * from "./repeater-schema";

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
