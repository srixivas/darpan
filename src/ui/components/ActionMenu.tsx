import { Fragment } from "preact";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import {
  actionRegistry,
  formatAriaShortcut,
  formatShortcutLabel,
  mac,
  resolveActionVariant,
  type ActionCtxBySurface,
  type ActionRegistry,
  type ActionSurface,
  type EvaluatedAction,
} from "../actions";
import { recordUiPluginError } from "../plugins";
import { groupActions } from "./action-bar-layout";
import {
  claimActiveMenu,
  clampMenuPosition,
  firstEnabledIndex,
  menuKeyNextIndex,
  type MenuNavItem,
  type Point,
} from "./action-menu-state";

export type ActionMenuCloseReason = "escape" | "tab" | "outside" | "run" | "other";

export type ActionMenuProps<S extends ActionSurface> = {
  readonly surface: S;
  readonly ctx: ActionCtxBySurface[S];
  readonly anchor: Point;
  readonly ariaLabel: string;
  readonly onClose: (reason: ActionMenuCloseReason) => void;
  readonly returnFocusTo?: HTMLElement | null;
  readonly onRestoreFocus?: () => void;
  readonly registry?: ActionRegistry;
  readonly testId?: string;
  readonly excludeIds?: readonly string[];
  readonly filter?: (action: EvaluatedAction) => boolean;
  readonly itemTestIds?: Readonly<Record<string, string>>;
};

/**
 * Shared ARIA context menu backed by `listActions(surface, ctx)`.
 * Groups items in canonical `ActionBar` order (`Send`, `Copy`, `Inspect`, `Edit`, `Danger`),
 * supports full keyboard navigation (Arrows, Home/End, type-ahead, Enter/Space, Escape/Tab),
 * viewport clamping, single-menu coordination, and focus restoration.
 */
export function ActionMenu<S extends ActionSurface>({
  surface,
  ctx,
  anchor,
  ariaLabel,
  onClose,
  returnFocusTo,
  onRestoreFocus,
  registry = actionRegistry,
  testId = "action-menu",
  excludeIds,
  filter,
  itemTestIds,
}: ActionMenuProps<S>) {
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const onCloseRef = useRef(onClose);
  const onRestoreFocusRef = useRef(onRestoreFocus);
  const returnFocusRef = useRef(returnFocusTo);
  onCloseRef.current = onClose;
  onRestoreFocusRef.current = onRestoreFocus;
  returnFocusRef.current = returnFocusTo;

  const excludeSet = useMemo(() => new Set(excludeIds ?? []), [excludeIds]);
  const actions = registry.listActions(surface, ctx).filter((a) => {
    if (excludeSet.has(a.id)) return false;
    if (filter && !filter(a)) return false;
    return true;
  });

  const buckets = useMemo(() => groupActions(actions), [actions]);
  const flatItems = useMemo<readonly EvaluatedAction[]>(
    () => buckets.flatMap((b) => b.actions),
    [buckets],
  );
  const navItems = useMemo<readonly MenuNavItem[]>(
    () => flatItems.map((a) => ({ id: a.id, label: a.resolvedLabel, enabled: a.status.ok })),
    [flatItems],
  );
  const navItemsRef = useRef(navItems);
  navItemsRef.current = navItems;

  function closeWith(reason: ActionMenuCloseReason): void {
    onCloseRef.current(reason);
    if (reason === "escape" || reason === "tab") {
      if (onRestoreFocusRef.current) {
        onRestoreFocusRef.current();
      } else if (returnFocusRef.current?.isConnected) {
        returnFocusRef.current.focus();
      }
    }
  }

  // Layout effect so Escape/Tab/pointerdown listeners and initial focus are live immediately
  // after commit, before any fast keystroke can arrive.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu) {
      const rect = menu.getBoundingClientRect();
      const clamped = clampMenuPosition(
        anchor,
        { width: rect.width, height: rect.height },
        { width: window.innerWidth, height: window.innerHeight },
      );
      menu.style.left = `${clamped.x}px`;
      menu.style.top = `${clamped.y}px`;
    }

    const firstIdx = firstEnabledIndex(navItemsRef.current);
    const firstId = firstIdx >= 0 ? navItemsRef.current[firstIdx]?.id : undefined;
    if (firstId !== undefined) {
      itemRefs.current.get(firstId)?.focus();
    } else {
      menu?.focus();
    }

    const releaseActive = claimActiveMenu(() => onCloseRef.current("other"));

    const onPointerDown = (e: PointerEvent): void => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      closeWith("outside");
    };

    const onDocKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeWith("escape");
      }
    };

    const onWindowBlur = (): void => closeWith("other");
    const onResize = (): void => closeWith("other");
    const onScroll = (): void => closeWith("other");
    const onWheel = (e: Event): void => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      closeWith("other");
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onDocKeyDown, true);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll);
    window.addEventListener("wheel", onWheel, { passive: true, capture: true });

    return () => {
      releaseActive();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onDocKeyDown, true);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", onWheel, true);
    };
  }, [anchor.x, anchor.y]);

  function onMenuKeyDown(e: KeyboardEvent): void {
    if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      closeWith("tab");
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeWith("escape");
      return;
    }
    const active = document.activeElement;
    const currentId = active instanceof HTMLElement ? active.dataset["actionId"] : undefined;
    const currentIdx =
      currentId !== undefined ? navItems.findIndex((item) => item.id === currentId) : -1;
    const hasMod = e.ctrlKey || e.metaKey || e.altKey;
    const nextIdx = menuKeyNextIndex(navItems, currentIdx, e.key, hasMod);
    if (nextIdx === null || nextIdx < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const nextId = navItems[nextIdx]?.id;
    if (nextId !== undefined) itemRefs.current.get(nextId)?.focus();
  }

  function runItem(action: EvaluatedAction): void {
    if (!action.status.ok) return;
    closeWith("run");
    try {
      const result = action.run(ctx);
      if (result && typeof (result as Promise<unknown>).catch === "function") {
        void (result as Promise<unknown>).catch((err: unknown) => {
          if (action.pluginId) recordUiPluginError(action.pluginId, err);
        });
      }
    } catch (err) {
      if (action.pluginId) recordUiPluginError(action.pluginId, err);
    }
  }

  if (buckets.length === 0) return null;

  return (
    <div
      ref={menuRef}
      class="action-menu"
      role="menu"
      aria-label={ariaLabel}
      data-testid={testId}
      tabIndex={-1}
      onKeyDown={onMenuKeyDown}
      style={{
        position: "fixed",
        left: `${anchor.x}px`,
        top: `${anchor.y}px`,
        zIndex: 1000,
      }}
    >
      {buckets.map((bucket, bucketIndex) => (
        <Fragment key={bucket.group}>
          {bucketIndex > 0 && <div class="action-menu-separator" role="separator" />}
          <div
            class="action-menu-group"
            role="group"
            aria-label={bucket.group}
            data-group={bucket.group}
          >
            <div class="action-menu-heading" aria-hidden="true">
              {bucket.group}
            </div>
            {bucket.actions.map((action) => {
              const disabled = !action.status.ok;
              const disabledReason = action.status.ok ? undefined : action.status.reason;
              const variant = resolveActionVariant(action);
              const shortcutText =
                action.shortcut !== undefined
                  ? formatShortcutLabel(action.shortcut, mac)
                  : undefined;
              const ariaShortcut =
                !disabled && action.shortcut !== undefined
                  ? formatAriaShortcut(action.shortcut, mac)
                  : undefined;
              const resolvedTestId = itemTestIds?.[action.id] ?? action.testId;
              return (
                <button
                  key={action.id}
                  ref={(el) => {
                    if (el) itemRefs.current.set(action.id, el);
                    else itemRefs.current.delete(action.id);
                  }}
                  type="button"
                  role="menuitem"
                  class={`action-menu-item${variant === "danger" ? " danger" : ""}`}
                  data-action-id={action.id}
                  data-variant={variant}
                  data-testid={resolvedTestId}
                  disabled={disabled}
                  aria-disabled={disabled ? "true" : undefined}
                  aria-keyshortcuts={ariaShortcut}
                  title={disabledReason ?? action.resolvedLabel}
                  onClick={() => runItem(action)}
                >
                  <span class="action-menu-icon" aria-hidden="true">
                    {action.icon ?? ""}
                  </span>
                  <span class="action-menu-text">
                    <span class="action-menu-label">{action.resolvedLabel}</span>
                    {disabledReason !== undefined && (
                      <span class="action-menu-reason">{disabledReason}</span>
                    )}
                  </span>
                  {shortcutText !== undefined && <kbd class="action-menu-kbd">{shortcutText}</kbd>}
                </button>
              );
            })}
          </div>
        </Fragment>
      ))}
    </div>
  );
}
