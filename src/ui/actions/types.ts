import type { ActionCtx } from "./context";

export const ACTION_GROUPS = ["Send", "Copy", "Inspect", "Edit", "Danger"] as const;
export type ActionGroup = (typeof ACTION_GROUPS)[number];

/** Canonical visual and menu order for action groups; `Danger` is always last. */
export const GROUP_ORDER: Readonly<Record<ActionGroup, number>> = {
  Send: 0,
  Copy: 1,
  Inspect: 2,
  Edit: 3,
  Danger: 4,
};

export const ACTION_SURFACES = [
  "history-detail",
  "history-row",
  "intercept-item",
  "intercept-queue",
  "repeater",
  "repeater-tab",
  "popup-queue",
  "popup-recent",
  "header",
] as const;
export type ActionSurface = (typeof ACTION_SURFACES)[number];

export type ActionEnabledResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

export const ENABLED: ActionEnabledResult = { ok: true };
export const disabledBecause = (reason: string): ActionEnabledResult => ({ ok: false, reason });

export type ModShortcut = `Mod+${"Shift+" | ""}${string}`;
export type SingleKeyShortcut = "F" | "D" | "R" | "?";
export type ShortcutChord = ModShortcut | SingleKeyShortcut;

export type ShortcutSpec =
  | ShortcutChord
  | {
      readonly chord: ShortcutChord;
      /** Optional single-key shortcut active while the Intercept queue listbox has focus. */
      readonly listKey?: SingleKeyShortcut;
      /** Description shown in the keyboard shortcut sheet when different from the button label. */
      readonly sheetText?: string;
      readonly listSheetText?: string;
    };

export const ACTION_VARIANTS = [
  "primary",
  "secondary",
  "ghost",
  "inspect",
  "ai",
  "danger",
] as const;
export type ActionVariant = (typeof ACTION_VARIANTS)[number];

export type ActionDef<TCtx = ActionCtx> = {
  readonly id: string;
  readonly label: string | ((ctx: TCtx) => string);
  readonly description?: string | ((ctx: TCtx) => string);
  readonly icon?: string;
  readonly group: ActionGroup;
  readonly priority?: number;
  readonly shortcut?: ShortcutSpec;
  readonly surfaces: readonly ActionSurface[];
  readonly variant?: ActionVariant;
  readonly primary?: boolean;
  readonly danger?: boolean;
  readonly secondary?: boolean;
  readonly testId?: string;
  readonly enabled: (ctx: TCtx) => ActionEnabledResult;
  readonly run: (ctx: TCtx) => void | Promise<void>;
};

/** Resolves the visual button variant from explicit `variant`, legacy flags, or group default. */
export function resolveActionVariant(
  def: Pick<ActionDef, "variant" | "primary" | "danger" | "secondary" | "group">,
): ActionVariant {
  if (def.variant !== undefined) return def.variant;
  if (def.primary) return "primary";
  if (def.danger) return "danger";
  if (def.group === "Inspect") return "inspect";
  if (def.secondary) return "secondary";
  return "secondary";
}

export const isMacPlatform = (platform: string): boolean => /mac|iphone|ipad|ipod/i.test(platform);

export function shortcutChordOf(spec: ShortcutSpec): ShortcutChord {
  return typeof spec === "string" ? spec : spec.chord;
}

function normalizeKey(rawKey: string): string {
  if (rawKey.toLowerCase() === "enter") return "Enter";
  return rawKey.length === 1 ? rawKey.toUpperCase() : rawKey;
}

/** Platform-aware shortcut badge text (`⌘↵`, `⌘⇧↵`, `⌘D`, `⌘R` on Mac; `Ctrl+...` elsewhere). */
export function formatShortcutLabel(spec: ShortcutSpec, mac: boolean): string {
  const chord = shortcutChordOf(spec);
  if (!chord.startsWith("Mod+")) return chord;
  const rest = chord.slice("Mod+".length);
  const shift = rest.startsWith("Shift+");
  const key = normalizeKey(shift ? rest.slice("Shift+".length) : rest);
  if (mac) {
    const keyGlyph = key === "Enter" ? "↵" : key;
    return `⌘${shift ? "⇧" : ""}${keyGlyph}`;
  }
  return `Ctrl+${shift ? "Shift+" : ""}${key}`;
}

/** Platform-aware `aria-keyshortcuts` value (`Meta+...` on Mac; `Control+...` elsewhere). */
export function formatAriaShortcut(spec: ShortcutSpec, mac: boolean): string {
  const chord = shortcutChordOf(spec);
  if (!chord.startsWith("Mod+")) return chord;
  const rest = chord.slice("Mod+".length);
  const shift = rest.startsWith("Shift+");
  const key = normalizeKey(shift ? rest.slice("Shift+".length) : rest);
  const mod = mac ? "Meta" : "Control";
  return `${mod}+${shift ? "Shift+" : ""}${key}`;
}

export function resolveActionLabel<TCtx>(
  def: { readonly label: string | ((ctx: TCtx) => string) },
  ctx: TCtx,
): string {
  return typeof def.label === "function" ? def.label(ctx) : def.label;
}

export function resolveActionTitle<TCtx>(
  def: {
    readonly label: string | ((ctx: TCtx) => string);
    readonly description?: string | ((ctx: TCtx) => string);
    readonly shortcut?: ShortcutSpec;
    readonly enabled: (ctx: TCtx) => ActionEnabledResult;
  },
  ctx: TCtx,
  mac: boolean,
): string | undefined {
  const state = def.enabled(ctx);
  if (!state.ok) return state.reason;
  const desc =
    def.description === undefined
      ? undefined
      : typeof def.description === "function"
        ? def.description(ctx)
        : def.description;
  if (def.shortcut !== undefined) {
    const base = desc ?? resolveActionLabel(def, ctx);
    return `${base} (${formatShortcutLabel(def.shortcut, mac)})`;
  }
  return desc;
}
