import { dropAction } from "./core/drop";
import { forwardAction } from "./core/forward";
import { forwardInterceptAction } from "./core/forward-intercept";
import { sendToRepeaterAction } from "./core/send-to-repeater";
import {
  formatAriaShortcut,
  formatShortcutLabel,
  isMacPlatform,
  shortcutChordOf,
  type ActionDef,
  type ActionSurface,
  type ShortcutSpec,
} from "./types";

export { isMacPlatform };

export type ShortcutAction = "forward" | "forwardIntercept" | "drop" | "sendToRepeater";

/**
 * Browser-reserved shortcuts that neither core actions nor plugins may claim.
 * Note: `Mod+R` and `Mod+D` are already intentionally swallowed in Darpan
 * (Intercept send-to-repeater and drop) and are excluded from this list.
 */
export const RESERVED_BROWSER_SHORTCUTS: readonly string[] = [
  "Mod+T",
  "Mod+W",
  "Mod+N",
  "Mod+L",
  "Mod+F",
  "Mod+P",
  "Mod+S",
  "Mod+H",
  "Mod+J",
  "Mod+Shift+I",
  "F5",
];

/** Global Darpan UI shortcuts that plugins may never override. */
export const GLOBAL_APP_SHORTCUTS: readonly string[] = ["?", "Mod+K"];

export function normalizeShortcutChord(raw: string): string {
  return raw
    .trim()
    .split("+")
    .map((part) => {
      const lower = part.trim().toLowerCase();
      if (lower === "mod") return "Mod";
      if (lower === "shift") return "Shift";
      if (lower === "alt") return "Alt";
      if (lower === "ctrl" || lower === "control") return "Ctrl";
      if (lower === "meta" || lower === "cmd") return "Meta";
      if (lower === "enter") return "Enter";
      if (lower === "escape" || lower === "esc") return "Escape";
      if (/^f\d{1,2}$/.test(lower)) return lower.toUpperCase();
      return part.trim().length === 1 ? part.trim().toUpperCase() : part.trim();
    })
    .join("+");
}

const RESERVED_SET = new Set(RESERVED_BROWSER_SHORTCUTS.map(normalizeShortcutChord));
const GLOBAL_APP_SET = new Set(GLOBAL_APP_SHORTCUTS.map(normalizeShortcutChord));

export function isReservedBrowserShortcut(spec: ShortcutSpec | string): boolean {
  const chord = typeof spec === "string" ? spec : shortcutChordOf(spec);
  return RESERVED_SET.has(normalizeShortcutChord(chord));
}

export type ShortcutConflict =
  | {
      readonly kind: "reserved";
      readonly actionId: string;
      readonly chord: string;
    }
  | {
      readonly kind: "duplicate";
      readonly actionId: string;
      readonly existingActionId: string;
      readonly surface: ActionSurface;
      readonly chord: string;
    };

export function checkShortcutConflicts(actions: readonly ActionDef[]): readonly ShortcutConflict[] {
  const conflicts: ShortcutConflict[] = [];
  const seen = new Map<string, string>();

  for (const action of actions) {
    if (action.shortcut === undefined) continue;
    const chord = normalizeShortcutChord(shortcutChordOf(action.shortcut));
    if (RESERVED_SET.has(chord)) {
      conflicts.push({ kind: "reserved", actionId: action.id, chord });
    }
    const listKey =
      typeof action.shortcut === "object" && action.shortcut.listKey !== undefined
        ? normalizeShortcutChord(action.shortcut.listKey)
        : undefined;

    for (const surface of action.surfaces) {
      const chordKey = `${surface}::chord::${chord}`;
      const existing = seen.get(chordKey);
      if (existing !== undefined && existing !== action.id) {
        conflicts.push({
          kind: "duplicate",
          actionId: action.id,
          existingActionId: existing,
          surface,
          chord,
        });
      } else {
        seen.set(chordKey, action.id);
      }

      if (listKey !== undefined) {
        const listSlot = `${surface}::list::${listKey}`;
        const existingList = seen.get(listSlot);
        if (existingList !== undefined && existingList !== action.id) {
          conflicts.push({
            kind: "duplicate",
            actionId: action.id,
            existingActionId: existingList,
            surface,
            chord: listKey,
          });
        } else {
          seen.set(listSlot, action.id);
        }
      }
    }
  }

  return conflicts;
}

export type ShortcutValidationResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

export function validatePluginShortcut(
  def: Pick<ActionDef, "id" | "shortcut" | "surfaces">,
  existing: readonly Pick<ActionDef, "id" | "shortcut" | "surfaces">[],
): ShortcutValidationResult {
  if (def.shortcut === undefined) return { ok: true };
  const chord = normalizeShortcutChord(shortcutChordOf(def.shortcut));
  if (RESERVED_SET.has(chord)) {
    return { ok: false, reason: `Shortcut "${chord}" is reserved by the browser` };
  }
  if (GLOBAL_APP_SET.has(chord)) {
    return { ok: false, reason: `Shortcut "${chord}" is reserved by Darpan` };
  }
  const listKey =
    typeof def.shortcut === "object" && def.shortcut.listKey !== undefined
      ? normalizeShortcutChord(def.shortcut.listKey)
      : undefined;

  for (const other of existing) {
    if (other.shortcut === undefined) continue;
    const sharedSurface = def.surfaces.find((s) => other.surfaces.includes(s));
    if (sharedSurface === undefined) continue;
    const otherChord = normalizeShortcutChord(shortcutChordOf(other.shortcut));
    if (otherChord === chord) {
      return {
        ok: false,
        reason: `Shortcut "${chord}" conflicts with "${other.id}" on "${sharedSurface}"`,
      };
    }
    const otherListKey =
      typeof other.shortcut === "object" && other.shortcut.listKey !== undefined
        ? normalizeShortcutChord(other.shortcut.listKey)
        : undefined;
    if (listKey !== undefined && otherListKey !== undefined && listKey === otherListKey) {
      return {
        ok: false,
        reason: `Shortcut "${listKey}" conflicts with "${other.id}" on "${sharedSurface}"`,
      };
    }
  }

  return { ok: true };
}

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
