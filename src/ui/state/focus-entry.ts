/** Written by the popup, read by the side panel: a popup cannot hand an id to a panel directly. */
export const FOCUS_KEY = "darpan.focusEntry";
export const FOCUS_MAX_AGE_MS = 10_000;

/** The entry id to focus, or null for anything stale or malformed (the key may outlive a click). */
export function parseFocusRequest(v: unknown, now: number): number | null {
  if (typeof v !== "object" || v === null) return null;
  const { id, at } = v as { id?: unknown; at?: unknown };
  if (typeof id !== "number" || !Number.isInteger(id) || typeof at !== "number") return null;
  if (at > now || now - at > FOCUS_MAX_AGE_MS) return null;
  return id;
}

export function requestEntryFocus(id: number): void {
  void chrome.storage.session.set({ [FOCUS_KEY]: { id, at: Date.now() } }).catch(() => undefined);
}

/** Calls `onFocus` for a request made before this page loaded and for each later one. */
export function watchEntryFocus(onFocus: (id: number) => void): () => void {
  const take = (value: unknown): void => {
    const id = parseFocusRequest(value, Date.now());
    if (id === null) return;
    void chrome.storage.session.remove(FOCUS_KEY).catch(() => undefined);
    onFocus(id);
  };
  const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    if (area === "session" && changes[FOCUS_KEY]) take(changes[FOCUS_KEY].newValue);
  };
  chrome.storage.onChanged.addListener(onChanged);
  void chrome.storage.session
    .get(FOCUS_KEY)
    .then((r) => take(r[FOCUS_KEY]))
    .catch(() => undefined);
  return () => chrome.storage.onChanged.removeListener(onChanged);
}
