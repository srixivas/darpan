import {
  ACTION_GROUPS,
  GROUP_ORDER,
  type ActionCtx,
  type ActionGroup,
  type ActionSurface,
  type EvaluatedAction,
} from "../actions";

export type PaletteItem = {
  readonly id: string;
  readonly surface: ActionSurface;
  readonly action: EvaluatedAction;
  readonly ctx: ActionCtx;
  readonly shortcutLabel?: string;
};

export type PaletteGroup = {
  readonly group: ActionGroup;
  readonly items: readonly PaletteItem[];
};

function descriptionOf(item: PaletteItem): string {
  const desc = item.action.description;
  if (desc === undefined) return "";
  if (typeof desc === "string") return desc;
  return desc(item.ctx);
}

function subsequenceScore(needle: string, haystack: string): number | null {
  let ni = 0;
  let consecutive = 0;
  let bonus = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) {
      ni += 1;
      consecutive += 1;
      bonus += consecutive;
    } else {
      consecutive = 0;
    }
  }
  return ni === needle.length ? 100 + Math.min(bonus, 90) : null;
}

/**
 * Scores a palette item against `rawQuery`.
 * Returns `null` when the item does not match; higher scores rank earlier within a group.
 */
export function scorePaletteMatch(rawQuery: string, item: PaletteItem): number | null {
  const q = rawQuery.trim().toLowerCase();
  if (q === "") return 0;

  const label = item.action.resolvedLabel.toLowerCase();
  if (label === q) return 1000;
  if (label.startsWith(q)) return 800;

  const words = label.split(/[\s\-_/]+/);
  if (words.some((w) => w.startsWith(q))) return 600;

  if (label.includes(q)) return 400;

  const extra = [descriptionOf(item), item.action.group, item.shortcutLabel ?? "", item.action.id]
    .join(" ")
    .toLowerCase();
  if (extra.includes(q)) return 200;

  return subsequenceScore(q, label);
}

/**
 * Filters `items` by `query` and groups them in canonical `Send → Copy → Inspect → Edit → Danger`
 * order, preserving score-descending then original order within each group.
 */
export function filterAndGroupPaletteItems(
  items: readonly PaletteItem[],
  query: string,
): readonly PaletteGroup[] {
  const byGroup = new Map<ActionGroup, { item: PaletteItem; score: number; index: number }[]>();
  for (const group of ACTION_GROUPS) byGroup.set(group, []);

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    const score = scorePaletteMatch(query, item);
    if (score === null) continue;
    byGroup.get(item.action.group)?.push({ item, score, index: i });
  }

  const groups: PaletteGroup[] = [];
  for (const group of ACTION_GROUPS) {
    const bucket = byGroup.get(group);
    if (!bucket || bucket.length === 0) continue;
    bucket.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.index - b.index;
    });
    groups.push({ group, items: bucket.map((b) => b.item) });
  }

  groups.sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group]);
  return groups;
}

export function flattenPaletteGroups(groups: readonly PaletteGroup[]): readonly PaletteItem[] {
  return groups.flatMap((g) => g.items);
}

/** Selects the first enabled item, falling back to index 0 when all visible items are disabled. */
export function initialPaletteIndex(items: readonly PaletteItem[]): number {
  if (items.length === 0) return -1;
  const firstEnabled = items.findIndex((item) => item.action.status.ok);
  return firstEnabled >= 0 ? firstEnabled : 0;
}

export function movePaletteIndex(
  items: readonly PaletteItem[],
  current: number,
  move: 1 | -1 | "home" | "end",
): number {
  const len = items.length;
  if (len === 0) return -1;
  if (move === "home") return 0;
  if (move === "end") return len - 1;
  if (current < 0 || current >= len) return move === 1 ? 0 : len - 1;
  return (current + move + len) % len;
}
