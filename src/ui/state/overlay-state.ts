import { signal } from "@preact/signals";
import { sheetOpen } from "./intercept-state";

export { sheetOpen };

export const paletteOpen = signal(false);

/** Incremented when the Command Palette invokes Paste cURL on the Repeater tab. */
export const pasteCurlTrigger = signal(0);

let sheetReturnFocus: HTMLElement | null = null;
let paletteReturnFocus: HTMLElement | null = null;

function restoreFocus(el: HTMLElement | null): void {
  if (el?.isConnected) {
    el.focus();
  }
}

export function openShortcutSheet(trigger?: HTMLElement | null): void {
  sheetReturnFocus =
    trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  paletteOpen.value = false;
  sheetOpen.value = true;
}

export function closeShortcutSheet(restore = true): void {
  sheetOpen.value = false;
  const target = sheetReturnFocus;
  sheetReturnFocus = null;
  if (restore) restoreFocus(target);
}

export function toggleShortcutSheet(trigger?: HTMLElement | null): void {
  if (sheetOpen.value) closeShortcutSheet(true);
  else openShortcutSheet(trigger);
}

export function openCommandPalette(trigger?: HTMLElement | null): void {
  paletteReturnFocus =
    trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  sheetOpen.value = false;
  paletteOpen.value = true;
}

export function closeCommandPalette(restore = true): void {
  paletteOpen.value = false;
  const target = paletteReturnFocus;
  paletteReturnFocus = null;
  if (restore) restoreFocus(target);
}

export function toggleCommandPalette(trigger?: HTMLElement | null): void {
  if (paletteOpen.value) closeCommandPalette(true);
  else openCommandPalette(trigger);
}

export type GlobalKeyInfo = {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
  readonly isComposing: boolean;
};

export type GlobalKeyContext = {
  readonly inEditable: boolean;
  readonly blocked: boolean;
  readonly sheetOpen: boolean;
  readonly paletteOpen: boolean;
};

export type GlobalOverlayAction = "palette" | "help" | null;

/**
 * Pure decision function for global AppShell shortcuts (`Mod+K` palette and `?` shortcut sheet).
 * Never fires inside editable inputs/CodeMirror editors or behind other open dialogs/menus.
 */
export function decideGlobalOverlayKey(
  e: GlobalKeyInfo,
  ctx: GlobalKeyContext,
  isMac: boolean,
): GlobalOverlayAction {
  if (e.altKey || e.isComposing || e.repeat) return null;

  const hasPrimary = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (hasPrimary && !e.shiftKey && e.key.toLowerCase() === "k") {
    if (ctx.paletteOpen) return "palette";
    if (ctx.inEditable || ctx.blocked || ctx.sheetOpen) return null;
    return "palette";
  }

  if (!e.ctrlKey && !e.metaKey && e.key === "?") {
    if (ctx.inEditable) return null;
    if (ctx.sheetOpen) return "help";
    if (ctx.blocked || ctx.paletteOpen) return null;
    return "help";
  }

  return null;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.matches("input, textarea, select")) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  if (target.closest(".cm-editor") !== null) return true;
  return false;
}
