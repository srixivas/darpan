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

export type ShortcutAction = "forward" | "forwardIntercept" | "drop" | "sendToRepeater";
export type KeyDecision = ShortcutAction | "help";

/** After the selected item changes on its own, shortcuts wait so no key acts on an unseen item. */
export const QUIET_MS = 300;

export const isMacPlatform = (platform: string): boolean => /mac|iphone|ipad|ipod/i.test(platform);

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

const MOD_LABEL: Record<ShortcutAction, [string, string]> = {
  forward: ["⌘↵", "Ctrl+Enter"],
  forwardIntercept: ["⌘⇧↵", "Ctrl+Shift+Enter"],
  drop: ["⌘D", "Ctrl+D"],
  sendToRepeater: ["⌘R", "Ctrl+R"],
};

export const shortcutLabel = (action: ShortcutAction, mac: boolean): string =>
  MOD_LABEL[action][mac ? 0 : 1];

/** Value for `aria-keyshortcuts`. */
export function ariaShortcut(action: ShortcutAction, mac: boolean): string {
  const mod = mac ? "Meta" : "Control";
  if (action === "drop") return `${mod}+D`;
  if (action === "sendToRepeater") return `${mod}+R`;
  return `${mod}+${action === "forward" ? "" : "Shift+"}Enter`;
}

export function shortcutRows(mac: boolean): { keys: string; text: string }[] {
  return [
    { keys: shortcutLabel("forward", mac), text: "Forward the selected item" },
    { keys: shortcutLabel("forwardIntercept", mac), text: "Forward and intercept its response" },
    { keys: shortcutLabel("drop", mac), text: "Drop the selected item" },
    { keys: shortcutLabel("sendToRepeater", mac), text: "Send selected request to Repeater" },
    { keys: "F", text: "Forward (queue list focused)" },
    { keys: "D", text: "Drop (queue list focused)" },
    { keys: "R", text: "Forward and intercept response (queue list focused)" },
    { keys: "↑ ↓", text: "Move through the queue" },
    { keys: "?", text: "Show or hide this list" },
  ];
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
