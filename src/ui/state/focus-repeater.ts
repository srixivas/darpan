import type { Surface } from "../../shared/dto";
import { session } from "./bg-client";

/**
 * Written by the popup when the user clicks Repeater on a recent entry; read by the side panel of
 * the window it was written for. The dashboard is routed through its URL hash instead, so a
 * handoff is never visible to several pages.
 */
export const REPEATER_FOCUS_KEY = "darpan.focusRepeater";
export const REPEATER_FOCUS_MAX_AGE_MS = 10_000;

export type RepeaterTargetSurface = "sidepanel";

export type RepeaterFocusRequest = {
  entryId: number;
  target: RepeaterTargetSurface;
  nonce: string;
  /** The window whose panel may take it; absent when the window is unknown. */
  windowId?: number;
};

export function parseRepeaterFocusRequest(v: unknown, now: number): RepeaterFocusRequest | null {
  if (typeof v !== "object" || v === null) return null;
  const { entryId, target, nonce, at, incognito, windowId } = v as Record<string, unknown>;
  if (typeof entryId !== "number" || !Number.isInteger(entryId)) return null;
  if (target !== "sidepanel") return null;
  if (typeof nonce !== "string" || nonce.length === 0 || nonce.length > 100) return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (at > now || now - at > REPEATER_FOCUS_MAX_AGE_MS) return null;
  if (incognito !== undefined && typeof incognito !== "boolean") return null;
  if (incognito === true) return null;
  if (windowId !== undefined && (typeof windowId !== "number" || !Number.isInteger(windowId)))
    return null;
  return { entryId, target, nonce, ...(windowId !== undefined ? { windowId } : {}) };
}

function makeNonce(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function isTabIncognito(tabId: number): Promise<boolean> {
  if (typeof chrome.tabs?.get !== "function") return true;
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab?.incognito !== false;
  } catch {
    return true;
  }
}

async function isIncognitoHandoffSource(): Promise<boolean> {
  if (typeof chrome === "undefined") return true;
  if (chrome.extension?.inIncognitoContext) return true;
  const s = session.value;
  const attachedTabId =
    s.kind === "attached" || s.kind === "attaching"
      ? s.tabId
      : s.kind === "error"
        ? s.tabId
        : undefined;
  const attachedCheck =
    attachedTabId !== undefined ? isTabIncognito(attachedTabId) : Promise.resolve(false);
  const activeTabsCheck =
    typeof chrome.tabs?.query === "function"
      ? chrome.tabs.query({ active: true, currentWindow: true }).catch(() => null)
      : Promise.resolve(null);
  const currentWinCheck =
    typeof chrome.windows?.getCurrent === "function"
      ? chrome.windows.getCurrent().catch(() => null)
      : Promise.resolve(null);

  const [attachedIncog, activeTabs, win] = await Promise.all([
    attachedCheck,
    activeTabsCheck,
    currentWinCheck,
  ]);
  if (attachedIncog) return true;
  if (activeTabs === null && win === null) return true;
  if (activeTabs !== null && activeTabs.some((t) => t?.incognito !== false)) return true;
  if (win !== null && win?.incognito !== false) return true;
  if (activeTabs !== null && activeTabs.length === 0 && win === null) return true;
  return false;
}

/** Resolves once the request is stored (or refused); pass it to `cancelRepeaterFocus` to retract. */
export function requestRepeaterFocus(
  entryId: number,
  target: RepeaterTargetSurface,
): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.storage?.session) return Promise.resolve();
  return isIncognitoHandoffSource().then(async (incognito) => {
    if (incognito) return;
    const windowId = (await chrome.windows?.getCurrent?.().catch(() => undefined))?.id;
    return chrome.storage.session
      .set({
        [REPEATER_FOCUS_KEY]: {
          entryId,
          target,
          nonce: makeNonce(),
          at: Date.now(),
          incognito: false,
          ...(windowId !== undefined ? { windowId } : {}),
        },
      })
      .catch(() => undefined);
  });
}

/** Retracts a request once it is stored, e.g. when the surface it was meant for could not open. */
export function cancelRepeaterFocus(written: Promise<void>): void {
  void written.then(() => chrome.storage.session.remove(REPEATER_FOCUS_KEY)).catch(() => undefined);
}

/** Calls `onFocus` for a pending Repeater handoff meant for this side panel's window, and clears the key. */
export function watchRepeaterFocus(
  surface: Surface,
  onFocus: (req: { entryId: number; nonce: string }) => void,
): () => void {
  if (surface !== "sidepanel") return () => undefined;

  const take = async (value: unknown): Promise<void> => {
    if (typeof chrome !== "undefined" && chrome.extension?.inIncognitoContext) return;
    const req = parseRepeaterFocusRequest(value, Date.now());
    if (!req) return;
    // Another window's panel must leave it alone; it is that window's request.
    if (req.windowId !== undefined && chrome.windows?.getCurrent) {
      const mine = await chrome.windows.getCurrent().catch(() => undefined);
      if (mine?.id !== req.windowId) return;
    }
    void chrome.storage.session.remove(REPEATER_FOCUS_KEY).catch(() => undefined);
    onFocus({ entryId: req.entryId, nonce: req.nonce });
  };

  const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    if (area === "session" && changes[REPEATER_FOCUS_KEY]) {
      void take(changes[REPEATER_FOCUS_KEY].newValue);
    }
  };

  chrome.storage.onChanged.addListener(onChanged);
  void chrome.storage.session
    .get(REPEATER_FOCUS_KEY)
    .then((r) => take(r[REPEATER_FOCUS_KEY]))
    .catch(() => undefined);
  return () => chrome.storage.onChanged.removeListener(onChanged);
}
