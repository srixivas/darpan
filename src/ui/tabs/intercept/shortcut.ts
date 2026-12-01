export type KeyInfo = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat: boolean;
  isComposing: boolean;
};

/** Where the key event happened, as the caller read it from the DOM. */
export type KeyContext = {
  /** An input, textarea or select. */
  isField: boolean;
  inRawEditor: boolean;
  inPanel: boolean;
  isBody: boolean;
};

export type ShortcutAction = "forward" | "forwardIntercept" | "drop";

/** After the selected item changes on its own, shortcuts wait so no key acts on an unseen item. */
export const QUIET_MS = 300;

export const isMacPlatform = (platform: string): boolean => /mac|iphone|ipad|ipod/i.test(platform);

export const isQuiet = (now: number, changedAt: number): boolean => now - changedAt < QUIET_MS;

/** Exactly one primary modifier: Cmd on mac (Ctrl+D is delete-forward there), Ctrl elsewhere. */
function hasPrimary(e: KeyInfo, mac: boolean): boolean {
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/**
 * `swallow` stops the browser's own shortcut (Ctrl/Cmd+D bookmarks the page) whenever focus is in
 * the Intercept panel, even when the key is not acted on.
 */
export function decide(
  e: KeyInfo,
  ctx: KeyContext,
  mac: boolean,
): { action: ShortcutAction | null; swallow: boolean } {
  const none = { action: null, swallow: false };
  if (e.altKey || e.isComposing || !hasPrimary(e, mac)) return none;
  const focused = ctx.inPanel || ctx.isBody || ctx.inRawEditor;
  if (!focused) return none;
  const isDrop = e.key.toLowerCase() === "d" && !e.shiftKey;
  const isForward = e.key === "Enter";
  if (!isDrop && !isForward) return none;
  const allowed = ctx.inRawEditor || !ctx.isField;
  if (e.repeat || !allowed) return { action: null, swallow: isDrop };
  if (isDrop) return { action: "drop", swallow: true };
  return { action: e.shiftKey ? "forwardIntercept" : "forward", swallow: false };
}
