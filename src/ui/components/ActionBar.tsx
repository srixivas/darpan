import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  actionRegistry,
  type ActionCtxBySurface,
  type ActionGroup,
  type ActionRegistry,
  type ActionSurface,
  type EvaluatedAction,
} from "../actions";
import { useWidth } from "../state/use-width";
import { ActionButton } from "./ActionButton";
import {
  canDemote,
  demoteInline,
  groupActions,
  partitionNarrowActions,
  pickActionBarMode,
  rovingNextIndex,
  type ActionBarMode,
} from "./action-bar-layout";
import { claimActiveMenu, MENU_EDGE_MARGIN } from "./action-menu-state";

export type ActionBarItemProps = {
  readonly compact: boolean;
  readonly tabIndex: number;
  readonly role?: "button" | "menuitem";
  readonly onBeforeRun?: () => void;
};

export type ActionBarProps<S extends ActionSurface> = {
  readonly surface: S;
  readonly ctx: ActionCtxBySurface[S];
  readonly ariaLabel: string;
  readonly registry?: ActionRegistry;
  readonly testId?: string;
  readonly className?: string;
  readonly mode?: ActionBarMode;
  readonly compact?: boolean;
  readonly showGroupLabels?: boolean;
  readonly excludeIds?: readonly string[];
  readonly filter?: (action: EvaluatedAction) => boolean;
  readonly pinnedIds?: readonly string[];
  readonly keepDangerInline?: boolean;
  readonly groupExtras?: Partial<Record<ActionGroup, ComponentChildren>>;
  readonly renderAction?: (
    action: EvaluatedAction,
    props: ActionBarItemProps,
  ) => ComponentChildren | undefined;
};

/**
 * Width the inline buttons need side by side. Shrinkable groups hide their overflow from
 * `scrollWidth`, so the buttons are summed instead (the 8px stands in for the flex gaps).
 */
function naturalWidth(main: HTMLElement, menu: HTMLElement | null): number {
  const buttons = [...main.querySelectorAll<HTMLElement>("button")].filter(
    (b) => !menu?.contains(b),
  );
  return buttons.reduce((sum, b) => sum + b.offsetWidth + 8, -8);
}

/**
 * Grouped, responsive toolbar backed by `listActions(surface, ctx)`.
 * Preserves canonical group order (`Send`, `Copy`, `Inspect`, `Edit`, `Danger` pinned right),
 * roving tabindex keyboard navigation, and 3 width modes (wide, medium, narrow with `More ▾`).
 */
export function ActionBar<S extends ActionSurface>({
  surface,
  ctx,
  ariaLabel,
  registry = actionRegistry,
  testId,
  className,
  mode: forcedMode,
  compact = false,
  showGroupLabels,
  excludeIds,
  filter,
  pinnedIds,
  keepDangerInline = true,
  groupExtras,
  renderAction,
}: ActionBarProps<S>) {
  const [barRef, width] = useWidth<HTMLDivElement>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const mode = pickActionBarMode(width, forcedMode);
  const displayLabels = showGroupLabels ?? (mode === "wide" && !compact);
  const isMedium = mode === "medium";
  const isNarrow = mode === "narrow";

  const excludeSet = useMemo(() => new Set(excludeIds ?? []), [excludeIds]);
  const pinnedSet = useMemo(() => new Set(pinnedIds ?? []), [pinnedIds]);

  const allActions = registry.listActions(surface, ctx).filter((a) => {
    if (excludeSet.has(a.id)) return false;
    if (filter && !filter(a)) return false;
    return true;
  });

  const basePartition = useMemo(
    () =>
      isNarrow
        ? partitionNarrowActions(allActions, pinnedSet, keepDangerInline)
        : { inline: allActions, overflow: [] as readonly EvaluatedAction[] },
    [isNarrow, allActions, pinnedSet, keepDangerInline],
  );
  // Wider fonts can make the pinned buttons exceed the bar. Rather than wrap or overlap, the
  // last secondary inline actions move into More, one at a time, until the row fits.
  const [demoted, setDemoted] = useState(0);
  const { inline, overflow } = useMemo(
    () => demoteInline(basePartition, demoted),
    [basePartition, demoted],
  );

  const inlineBuckets = useMemo(() => groupActions(inline), [inline]);
  const overflowBuckets = useMemo(() => groupActions(overflow), [overflow]);

  const overflowGroupsWithExtras = useMemo(() => {
    if (!isNarrow || !groupExtras) return new Set<ActionGroup>();
    const inlineGroups = new Set(inlineBuckets.map((b) => b.group));
    const set = new Set<ActionGroup>();
    for (const b of overflowBuckets) {
      if (groupExtras[b.group] !== undefined) set.add(b.group);
    }
    for (const group of Object.keys(groupExtras) as ActionGroup[]) {
      if (groupExtras[group] !== undefined && !inlineGroups.has(group)) {
        set.add(group);
      }
    }
    return set;
  }, [isNarrow, groupExtras, inlineBuckets, overflowBuckets]);

  const mainRef = useRef<HTMLDivElement>(null);
  const fitKey = `${width}|${basePartition.inline.map((a) => a.id).join(",")}`;
  const lastFitKey = useRef(fitKey);
  useLayoutEffect(() => {
    if (!isNarrow) return;
    if (lastFitKey.current !== fitKey) {
      lastFitKey.current = fitKey;
      if (demoted !== 0) {
        setDemoted(0);
        return;
      }
    }
    const main = mainRef.current;
    if (
      main &&
      naturalWidth(main, menuRef.current) > main.clientWidth + 1 &&
      canDemote(basePartition, demoted)
    ) {
      setDemoted(demoted + 1);
    }
    // Measured only when the width or inline set changes: forcing layout on every render of a
    // busy queue is costly.
  }, [isNarrow, fitKey, demoted]);

  const hasOverflow = overflow.length > 0 || overflowGroupsWithExtras.size > 0;

  useEffect(() => {
    if (!hasOverflow && menuOpen) setMenuOpen(false);
  }, [hasOverflow, menuOpen]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const anchor = moreRef.current;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const gap = 4;
    const margin = MENU_EDGE_MARGIN;
    const rect = anchor.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const maxLeft = Math.max(margin, window.innerWidth - menuRect.width - margin);
    const left = Math.max(margin, Math.min(rect.left, maxLeft));

    const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    let top: number;
    if (menuRect.height <= spaceBelow) {
      top = rect.bottom + gap;
    } else if (menuRect.height <= spaceAbove || spaceAbove > spaceBelow) {
      top = Math.max(margin, rect.top - menuRect.height - gap);
    } else {
      const maxTop = Math.max(margin, window.innerHeight - menuRect.height - margin);
      top = Math.max(margin, Math.min(rect.bottom + gap, maxTop));
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }, [menuOpen, overflow.length]);

  useEffect(() => {
    if (!menuOpen) return;
    const releaseActive = claimActiveMenu(() => setMenuOpen(false));
    const onDocPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || moreRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuOpen(false);
        moreRef.current?.focus();
      }
    };
    const onResize = () => setMenuOpen(false);
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDocPointerDown);
    document.addEventListener("keydown", onDocKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      releaseActive();
      document.removeEventListener("pointerdown", onDocPointerDown);
      document.removeEventListener("keydown", onDocKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menuOpen]);

  const firstEnabledId = useMemo(
    () => inline.find((a) => a.status.ok)?.id ?? inline[0]?.id ?? null,
    [inline],
  );
  const activeFocusId =
    focusId !== null && inline.some((a) => a.id === focusId && a.status.ok)
      ? focusId
      : firstEnabledId;

  function onToolbarKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (!target || target.tagName !== "BUTTON") return;
    if (menuRef.current?.contains(target)) return;
    const bar = barRef.current;
    if (!bar) return;
    const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")].filter(
      (btn) => !menuRef.current?.contains(btn),
    );
    const current = buttons.indexOf(target as HTMLButtonElement);
    if (current < 0) return;
    const next = rovingNextIndex(current, buttons.length, e.key);
    if (next === null) return;
    e.preventDefault();
    const nextBtn = buttons[next];
    if (nextBtn) {
      nextBtn.focus();
      const id = nextBtn.dataset["actionId"];
      if (id) setFocusId(id);
    }
  }

  function renderOne(action: EvaluatedAction, inMenu: boolean): ComponentChildren {
    const isItemCompact = !inMenu && (isMedium || (isNarrow && !action.primary && !action.danger));
    const itemProps: ActionBarItemProps = {
      compact: isItemCompact,
      tabIndex: inMenu ? 0 : action.id === activeFocusId ? 0 : -1,
      ...(inMenu ? { role: "menuitem" as const, onBeforeRun: () => setMenuOpen(false) } : {}),
    };
    const custom = renderAction?.(action, itemProps);
    if (custom !== undefined) return custom;
    return (
      <ActionButton
        key={action.id}
        actionId={action.id}
        ctx={ctx}
        registry={registry}
        compact={itemProps.compact}
        tabIndex={itemProps.tabIndex}
        {...(itemProps.role !== undefined ? { role: itemProps.role } : {})}
        {...(itemProps.onBeforeRun !== undefined ? { onBeforeRun: itemProps.onBeforeRun } : {})}
      />
    );
  }

  const nonDangerInline = inlineBuckets.filter((b) => b.group !== "Danger");
  const dangerInline = inlineBuckets.find((b) => b.group === "Danger");

  // Include groups that only have groupExtras (e.g. legacy plugin slot in Inspect) when not narrow.
  const extraOnlyGroups: ActionGroup[] = [];
  if (!isNarrow && groupExtras) {
    const present = new Set(inlineBuckets.map((b) => b.group));
    for (const g of ["Send", "Copy", "Inspect", "Edit"] as const) {
      if (!present.has(g) && groupExtras[g] !== undefined) {
        extraOnlyGroups.push(g);
      }
    }
  }

  const classes = [
    "action-bar",
    `action-bar-${mode}`,
    compact ? "action-bar-compact" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={ariaLabel}
      class={classes}
      data-testid={testId}
      data-mode={mode}
      onKeyDown={onToolbarKeyDown}
    >
      <div class="action-bar-main" ref={mainRef}>
        {nonDangerInline.map((bucket) => (
          <div
            key={bucket.group}
            class="action-group"
            data-group={bucket.group}
            role="group"
            aria-label={bucket.group}
          >
            {displayLabels && (
              <span class="action-group-label" aria-hidden="true">
                {bucket.group}
              </span>
            )}
            <div class="action-group-items">
              {bucket.actions.map((a) => renderOne(a, false))}
              {!isNarrow && groupExtras?.[bucket.group]}
            </div>
          </div>
        ))}
        {extraOnlyGroups.map((group) => (
          <div key={group} class="action-group" data-group={group} role="group" aria-label={group}>
            {displayLabels && (
              <span class="action-group-label" aria-hidden="true">
                {group}
              </span>
            )}
            <div class="action-group-items">{groupExtras?.[group]}</div>
          </div>
        ))}
        {hasOverflow && (
          <div class="action-overflow-wrap">
            <button
              ref={moreRef}
              type="button"
              class="action-btn secondary action-more-btn"
              data-variant="secondary"
              data-testid="action-bar-more"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              tabIndex={activeFocusId === null ? 0 : -1}
              onClick={() => setMenuOpen((o) => !o)}
            >
              More ▾
            </button>
            {menuOpen && (
              <div
                ref={menuRef}
                role="menu"
                class="action-overflow-menu"
                data-testid="action-bar-overflow-menu"
              >
                {overflowBuckets.map((bucket) => (
                  <div
                    key={bucket.group}
                    class="action-overflow-group"
                    data-group={bucket.group}
                    role="group"
                    aria-label={bucket.group}
                  >
                    <div class="action-overflow-heading">{bucket.group}</div>
                    <div class="action-overflow-items">
                      {bucket.actions.map((a) => renderOne(a, true))}
                      {groupExtras?.[bucket.group]}
                    </div>
                  </div>
                ))}
                {[...overflowGroupsWithExtras]
                  .filter((g) => !overflowBuckets.some((b) => b.group === g))
                  .map((group) => (
                    <div
                      key={group}
                      class="action-overflow-group"
                      data-group={group}
                      role="group"
                      aria-label={group}
                    >
                      <div class="action-overflow-heading">{group}</div>
                      <div class="action-overflow-items">{groupExtras?.[group]}</div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>
      {dangerInline && (
        <div
          class="action-group action-group-danger"
          data-group="Danger"
          role="group"
          aria-label="Danger"
        >
          {displayLabels && (
            <span class="action-group-label" aria-hidden="true">
              Danger
            </span>
          )}
          <div class="action-group-items">
            {dangerInline.actions.map((a) => renderOne(a, false))}
            {!isNarrow && groupExtras?.Danger}
          </div>
        </div>
      )}
    </div>
  );
}
