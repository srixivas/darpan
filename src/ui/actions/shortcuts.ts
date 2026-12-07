import { dropAction } from "./core/drop";
import { forwardAction } from "./core/forward";
import { forwardInterceptAction } from "./core/forward-intercept";
import { sendToRepeaterAction } from "./core/send-to-repeater";
import {
  formatAriaShortcut,
  formatShortcutLabel,
  isMacPlatform,
  type ActionDef,
  type ShortcutSpec,
} from "./types";

export { isMacPlatform };

export type ShortcutAction = "forward" | "forwardIntercept" | "drop" | "sendToRepeater";

/** Selector matching open modals, convert results, and menus that block background shortcuts. */
export const MODAL_OVERLAY_SELECTOR =
  ".modal-backdrop, .convert-result, .convert-menu, .action-menu, .action-overflow-menu";

export function isOverlayBlocked(root: Pick<ParentNode, "querySelector">): boolean {
  return root.querySelector(MODAL_OVERLAY_SELECTOR) !== null;
}

export const mac = isMacPlatform(
  typeof navigator === "undefined" ? "" : (navigator.platform ?? ""),
);

const SHORTCUT_ACTIONS: Readonly<Record<ShortcutAction, ActionDef>> = {
  forward: forwardAction,
  forwardIntercept: forwardInterceptAction,
  drop: dropAction,
  sendToRepeater: sendToRepeaterAction,
};

function specOf(action: ShortcutAction): ShortcutSpec {
  const spec = SHORTCUT_ACTIONS[action].shortcut;
  if (!spec) throw new Error(`Missing shortcut spec for "${action}"`);
  return spec;
}

export function shortcutLabel(action: ShortcutAction, isMac: boolean): string {
  return formatShortcutLabel(specOf(action), isMac);
}

export function ariaShortcut(action: ShortcutAction, isMac: boolean): string {
  return formatAriaShortcut(specOf(action), isMac);
}

export function shortcutRows(isMac: boolean): { keys: string; text: string }[] {
  const ordered: readonly ShortcutAction[] = [
    "forward",
    "forwardIntercept",
    "drop",
    "sendToRepeater",
  ];
  const primaryRows = ordered.map((key) => {
    const def = SHORTCUT_ACTIONS[key];
    const spec = specOf(key);
    const text =
      typeof spec === "object" && spec.sheetText !== undefined
        ? spec.sheetText
        : typeof def.label === "string"
          ? def.label
          : def.id;
    return { keys: formatShortcutLabel(spec, isMac), text };
  });

  const listOrder: readonly ShortcutAction[] = ["forward", "drop", "forwardIntercept"];
  const listRows = listOrder.flatMap((key) => {
    const spec = specOf(key);
    if (typeof spec !== "object" || !spec.listKey || !spec.listSheetText) return [];
    return [{ keys: spec.listKey, text: spec.listSheetText }];
  });

  return [
    ...primaryRows,
    ...listRows,
    { keys: "↑ ↓", text: "Move through the queue" },
    { keys: "?", text: "Show or hide this list" },
  ];
}
