import { ACTION_GROUPS, type ActionGroup, type EvaluatedAction } from "../actions";

export type ActionBarMode = "wide" | "medium" | "narrow";

export const ACTION_BAR_NARROW_MAX = 420;
export const ACTION_BAR_MEDIUM_MAX = 640;

export type ActionGroupBucket = {
  readonly group: ActionGroup;
  readonly actions: readonly EvaluatedAction[];
};

export type NarrowPartition = {
  readonly inline: readonly EvaluatedAction[];
  readonly overflow: readonly EvaluatedAction[];
};

/** Maps observed bar width to wide (>640), medium (421..640), or narrow (<=420). */
export function pickActionBarMode(width: number, forced?: ActionBarMode): ActionBarMode {
  if (forced !== undefined) return forced;
  if (width <= 0) return "wide";
  if (width <= ACTION_BAR_NARROW_MAX) return "narrow";
  if (width <= ACTION_BAR_MEDIUM_MAX) return "medium";
  return "wide";
}

/** Groups evaluated actions in canonical Send -> Copy -> Inspect -> Edit -> Danger order. */
export function groupActions(actions: readonly EvaluatedAction[]): readonly ActionGroupBucket[] {
  const byGroup = new Map<ActionGroup, EvaluatedAction[]>();
  for (const action of actions) {
    const list = byGroup.get(action.group);
    if (list) list.push(action);
    else byGroup.set(action.group, [action]);
  }
  const buckets: ActionGroupBucket[] = [];
  for (const group of ACTION_GROUPS) {
    const list = byGroup.get(group);
    if (list && list.length > 0) {
      buckets.push({ group, actions: list });
    }
  }
  return buckets;
}

/** Splits actions into inline (primary, optionally danger, pinned) and overflow (More menu) for narrow widths. */
export function partitionNarrowActions(
  actions: readonly EvaluatedAction[],
  pinnedIds?: ReadonlySet<string>,
  keepDangerInline = true,
): NarrowPartition {
  const inline: EvaluatedAction[] = [];
  const overflow: EvaluatedAction[] = [];

  for (const action of actions) {
    const isDanger = Boolean(action.danger) || action.group === "Danger";
    const isPinned =
      Boolean(action.primary) ||
      (keepDangerInline && isDanger) ||
      (pinnedIds?.has(action.id) ?? false);
    if (isPinned) {
      inline.push(action);
    } else {
      overflow.push(action);
    }
  }

  if (inline.length === 0 && overflow.length > 0) {
    const first = overflow.shift();
    if (first) inline.push(first);
  }

  return { inline, overflow };
}

function isDemotable(action: EvaluatedAction): boolean {
  return !action.primary && !action.danger && action.group !== "Danger";
}

/** True while another secondary inline action can still move into More. */
export function canDemote(partition: NarrowPartition, count: number): boolean {
  return partition.inline.filter(isDemotable).length > count;
}

/** Moves the last `count` secondary inline actions into the overflow list; primary and danger stay. */
export function demoteInline(partition: NarrowPartition, count: number): NarrowPartition {
  if (count <= 0) return partition;
  const moved = new Set(partition.inline.filter(isDemotable).slice(-count));
  return {
    inline: partition.inline.filter((a) => !moved.has(a)),
    overflow: [...partition.inline.filter((a) => moved.has(a)), ...partition.overflow],
  };
}

/** Computes next roving-tabindex focus target for toolbar arrow/Home/End navigation. */
export function rovingNextIndex(current: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
