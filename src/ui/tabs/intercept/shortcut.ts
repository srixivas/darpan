import {
  ariaShortcut,
  isMacPlatform,
  shortcutLabel,
  shortcutRows,
  type ShortcutAction,
} from "../../actions/shortcuts";

export { ariaShortcut, isMacPlatform, shortcutLabel, shortcutRows, type ShortcutAction };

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
  /** The queue listbox itself has focus. */
  inList: boolean;
  /** A dialog, confirm or sheet is open: no action may fire behind it. */
  blocked: boolean;
  /** No shortcut sheet is rendered here (the popup), so "?" must not open an invisible one. */
  noHelp?: boolean;
};

export type KeyDecision = ShortcutAction | "help";

/** After the selected item changes on its own, shortcuts wait so no key acts on an unseen item. */
export const QUIET_MS = 300;

export const isQuiet = (now: number, changedAt: number): boolean => now - changedAt < QUIET_MS;

/**
 * Runs `act` now, or once the quiet window after `changedAt` has passed. The key is never lost:
 * it waits (at most QUIET_MS) and then acts on whatever is selected by then, so a fast user is
 * delayed instead of ignored.
 */
export function runWhenQuiet(
  now: number,
  changedAt: number,
  act: () => void,
  schedule: (fn: () => void, ms: number) => unknown = setTimeout,
): void {
  if (!isQuiet(now, changedAt)) act();
  else schedule(act, QUIET_MS - (now - changedAt));
}

/** Exactly one primary modifier: Cmd on mac (Ctrl+D is delete-forward there), Ctrl elsewhere. */
function hasPrimary(e: KeyInfo, mac: boolean): boolean {
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

const SINGLE: Record<string, ShortcutAction> = {
  f: "forward",
  d: "drop",
  r: "forwardIntercept",
};

/**
 * `swallow` stops the browser's own shortcut (Ctrl/Cmd+D bookmarks the page, Ctrl/Cmd+R reloads)
 * whenever focus is in the Intercept panel, even when the key is not acted on.
 */
export function decide(
  e: KeyInfo,
  ctx: KeyContext,
  mac: boolean,
): { action: KeyDecision | null; swallow: boolean } {
  const none = { action: null, swallow: false };
  if (e.altKey || e.isComposing) return none;
  if (!e.ctrlKey && !e.metaKey) return decideSingle(e, ctx);
  if (!hasPrimary(e, mac)) return none;
  const focused = ctx.inPanel || ctx.isBody || ctx.inRawEditor;
  if (!focused) return none;
  const isDrop = e.key.toLowerCase() === "d" && !e.shiftKey;
  const isRepeat = e.key.toLowerCase() === "r" && !e.shiftKey && !ctx.noHelp;
  const isForward = e.key === "Enter";
  if (!isDrop && !isRepeat && !isForward) return none;
  const allowed = (ctx.inRawEditor || !ctx.isField) && !ctx.blocked;
  if (e.repeat || !allowed) return { action: null, swallow: isDrop || isRepeat };
  if (isDrop) return { action: "drop", swallow: true };
  if (isRepeat) return { action: "sendToRepeater", swallow: true };
  return { action: e.shiftKey ? "forwardIntercept" : "forward", swallow: false };
}

function decideSingle(
  e: KeyInfo,
  ctx: KeyContext,
): { action: KeyDecision | null; swallow: boolean } {
  const none = { action: null, swallow: false };
  if (e.repeat) return none;
  const outsideFields = !ctx.isField && !ctx.inRawEditor;
  if (e.key === "?") {
    return outsideFields && !ctx.noHelp && (ctx.inPanel || ctx.isBody)
      ? { action: "help", swallow: false }
      : none;
  }
  if (e.shiftKey || ctx.blocked || !ctx.inList || ctx.isField) return none;
  const action = SINGLE[e.key.toLowerCase()];
  return action ? { action, swallow: false } : none;
}
