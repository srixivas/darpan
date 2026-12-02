import type { Surface } from "../../shared/dto";
import { session } from "./bg-client";

/** Written by the popup when the user clicks Repeater on a recent entry; read by the target surface. */
export const REPEATER_FOCUS_KEY = "darpan.focusRepeater";
export const REPEATER_FOCUS_MAX_AGE_MS = 10_000;

export type RepeaterTargetSurface = Exclude<Surface, "popup">;

export type RepeaterFocusRequest = {
  entryId: number;
  target: RepeaterTargetSurface;
  nonce: string;
};

export function parseRepeaterFocusRequest(v: unknown, now: number): RepeaterFocusRequest | null {
  if (typeof v !== "object" || v === null) return null;
  const { entryId, target, nonce, at, incognito } = v as Record<string, unknown>;
  if (typeof entryId !== "number" || !Number.isInteger(entryId)) return null;
  if (target !== "sidepanel" && target !== "dashboard") return null;
  if (typeof nonce !== "string" || nonce.length === 0 || nonce.length > 100) return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (at > now || now - at > REPEATER_FOCUS_MAX_AGE_MS) return null;
  if (incognito !== undefined && typeof incognito !== "boolean") return null;
  if (incognito === true) return null;
  return { entryId, target, nonce };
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

export function requestRepeaterFocus(entryId: number, target: RepeaterTargetSurface): void {
  if (typeof chrome === "undefined" || !chrome.storage?.session) return;
  void isIncognitoHandoffSource().then((incognito) => {
    if (incognito) return;
    return chrome.storage.session
      .set({
        [REPEATER_FOCUS_KEY]: {
          entryId,
          target,
          nonce: makeNonce(),
          at: Date.now(),
          incognito: false,
        },
      })
      .catch(() => undefined);
  });
}

/** Calls `onFocus` for a pending Repeater handoff targeting `surface`, and clears the key. */
export function watchRepeaterFocus(
  surface: Surface,
  onFocus: (req: { entryId: number; nonce: string }) => void,
): () => void {
  if (surface === "popup") return () => undefined;

  const take = (value: unknown): void => {
    if (typeof chrome !== "undefined" && chrome.extension?.inIncognitoContext) return;
    const req = parseRepeaterFocusRequest(value, Date.now());
    if (!req || req.target !== surface) return;
    void chrome.storage.session.remove(REPEATER_FOCUS_KEY).catch(() => undefined);
    onFocus({ entryId: req.entryId, nonce: req.nonce });
  };

  const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    if (area === "session" && changes[REPEATER_FOCUS_KEY]) {
      take(changes[REPEATER_FOCUS_KEY].newValue);
    }
  };

  chrome.storage.onChanged.addListener(onChanged);
  void chrome.storage.session
    .get(REPEATER_FOCUS_KEY)
    .then((r) => take(r[REPEATER_FOCUS_KEY]))
    .catch(() => undefined);
  return () => chrome.storage.onChanged.removeListener(onChanged);
}
