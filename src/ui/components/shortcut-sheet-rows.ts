import {
  formatShortcutLabel,
  type ActionRegistry,
  type ActionSurface,
  type RegisteredAction,
  type ShortcutSpec,
} from "../actions";
import type { Section } from "../state/nav";

export type ShortcutSheetRow = {
  readonly keys: string;
  readonly text: string;
};

export type ShortcutSheetSection = {
  readonly id: string;
  readonly title: string;
  readonly rows: readonly ShortcutSheetRow[];
};

function labelOf(action: RegisteredAction): string {
  if (typeof action.label === "string") return action.label;
  if (typeof action.description === "string") return action.description;
  return action.id;
}

function rowTextOf(action: RegisteredAction, spec: ShortcutSpec): string {
  if (typeof spec === "object" && spec.sheetText !== undefined) return spec.sheetText;
  return labelOf(action);
}

function collectSurfaceActions(
  registry: ActionRegistry,
  surfaces: readonly ActionSurface[],
): RegisteredAction[] {
  const seen = new Set<string>();
  const actions: RegisteredAction[] = [];
  for (const surface of surfaces) {
    for (const action of registry.listActions(surface)) {
      if (action.shortcut === undefined || seen.has(action.id)) continue;
      seen.add(action.id);
      actions.push(action);
    }
  }
  return actions;
}

function rowsForActions(actions: readonly RegisteredAction[], isMac: boolean): ShortcutSheetRow[] {
  const primary: ShortcutSheetRow[] = [];
  const listRows: ShortcutSheetRow[] = [];

  for (const action of actions) {
    const spec = action.shortcut;
    if (spec === undefined) continue;
    primary.push({
      keys: formatShortcutLabel(spec, isMac),
      text: rowTextOf(action, spec),
    });
    if (
      typeof spec === "object" &&
      spec.listKey !== undefined &&
      spec.listSheetText !== undefined
    ) {
      listRows.push({
        keys: spec.listKey,
        text: spec.listSheetText,
      });
    }
  }

  return [...primary, ...listRows];
}

/**
 * Generates grouped shortcut sheet sections dynamically from `registry`,
 * combining registered action shortcuts with global navigation/palette/help rows.
 */
export function buildShortcutSheetSections(
  registry: ActionRegistry,
  isMac: boolean,
  activeSection?: Section,
): readonly ShortcutSheetSection[] {
  const globalSection: ShortcutSheetSection = {
    id: "global",
    title: "Global",
    rows: [
      { keys: formatShortcutLabel("Mod+K", isMac), text: "Open command palette" },
      { keys: "?", text: "Show or hide keyboard shortcuts" },
      { keys: "Shift+F10 / ContextMenu", text: "Open context menu on focused item" },
    ],
  };

  const interceptRows: ShortcutSheetRow[] = [
    ...rowsForActions(
      collectSurfaceActions(registry, ["intercept-item", "intercept-queue"]),
      isMac,
    ),
    { keys: "↑ ↓", text: "Move through the queue" },
  ];

  const historyRows: ShortcutSheetRow[] = [
    ...rowsForActions(collectSurfaceActions(registry, ["history-detail", "history-row"]), isMac),
    { keys: "/", text: "Focus history filter" },
  ];

  const repeaterRows: ShortcutSheetRow[] = rowsForActions(
    collectSurfaceActions(registry, ["repeater", "repeater-tab"]),
    isMac,
  );

  const headerRows: ShortcutSheetRow[] = rowsForActions(
    collectSurfaceActions(registry, ["header"]),
    isMac,
  );

  const byId = new Map<string, ShortcutSheetSection>([
    ["global", globalSection],
    ["Intercept", { id: "Intercept", title: "Intercept", rows: interceptRows }],
    ["History", { id: "History", title: "History", rows: historyRows }],
  ]);

  if (repeaterRows.length > 0) {
    byId.set("Repeater", { id: "Repeater", title: "Repeater", rows: repeaterRows });
  }
  if (headerRows.length > 0) {
    byId.set("header", { id: "header", title: "Window", rows: headerRows });
  }

  const orderedIds: string[] = [];
  if (activeSection !== undefined && byId.has(activeSection)) {
    orderedIds.push(activeSection);
  }
  for (const id of ["global", "Intercept", "History", "Repeater", "header"]) {
    if (byId.has(id) && !orderedIds.includes(id)) {
      orderedIds.push(id);
    }
  }

  return orderedIds
    .map((id) => byId.get(id))
    .filter((s): s is ShortcutSheetSection => s !== undefined && s.rows.length > 0);
}
