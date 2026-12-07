import { useCallback, useState } from "preact/hooks";
import type { Point } from "./action-menu-state";

export type ContextMenuKeyLike = {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
};

export function isContextMenuKey(e: ContextMenuKeyLike): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  return e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
}

export type ContextMenuGuardInput = {
  readonly isInputField: boolean;
  readonly inCmSearch: boolean;
  readonly hasSelection: boolean;
  readonly defaultPrevented: boolean;
};

/** Returns true when the native browser context menu or CodeMirror convert-menu should win. */
export function shouldIgnoreContextMenu(input: ContextMenuGuardInput): boolean {
  return input.defaultPrevented || input.isInputField || input.inCmSearch || input.hasSelection;
}

export function hasActiveTextSelection(): boolean {
  if (typeof window === "undefined") return false;
  const sel = window.getSelection();
  return sel !== null && !sel.isCollapsed && sel.toString().length > 0;
}

export function shouldSkipContextEvent(e: Event, opts?: { allowSelection?: boolean }): boolean {
  const target = e.target instanceof Element ? e.target : null;
  const isInputField = target !== null && target.closest("input, textarea, select") !== null;
  const inCmSearch = target !== null && target.closest(".cm-panels, .cm-search") !== null;
  const hasSelection = opts?.allowSelection ? false : hasActiveTextSelection();
  return shouldIgnoreContextMenu({
    isInputField,
    inCmSearch,
    hasSelection,
    defaultPrevented: e.defaultPrevented,
  });
}

export type ContextMenuState<T> = {
  readonly data: T;
  readonly anchor: Point;
  readonly origin: HTMLElement | null;
};

export type ContextMenuOpenOptions = {
  /** Override the element that receives focus when the menu closes with Escape/Tab. */
  readonly origin?: HTMLElement | null;
  /** Allow opening even if there is an active document text selection (e.g. row-level triggers). */
  readonly allowSelection?: boolean;
};

export type ContextMenuController<T> = {
  readonly menu: ContextMenuState<T> | null;
  readonly openAt: (data: T, anchor: Point, origin: HTMLElement | null) => void;
  readonly close: () => void;
  readonly handleContextMenu: (data: T, e: MouseEvent, opts?: ContextMenuOpenOptions) => boolean;
  readonly handleKeyDown: (data: T, e: KeyboardEvent, opts?: ContextMenuOpenOptions) => boolean;
};

export function useContextMenu<T>(): ContextMenuController<T> {
  const [menu, setMenu] = useState<ContextMenuState<T> | null>(null);

  const openAt = useCallback((data: T, anchor: Point, origin: HTMLElement | null) => {
    setMenu({ data, anchor, origin });
  }, []);

  const close = useCallback(() => {
    setMenu(null);
  }, []);

  const handleContextMenu = useCallback(
    (data: T, e: MouseEvent, opts?: ContextMenuOpenOptions): boolean => {
      if (shouldSkipContextEvent(e, opts)) return false;
      e.preventDefault();
      e.stopPropagation();
      const fallbackOrigin =
        e.currentTarget instanceof HTMLElement
          ? e.currentTarget
          : e.target instanceof HTMLElement
            ? e.target
            : null;
      const origin = opts?.origin !== undefined ? opts.origin : fallbackOrigin;
      setMenu({ data, anchor: { x: e.clientX, y: e.clientY }, origin });
      return true;
    },
    [],
  );

  const handleKeyDown = useCallback(
    (data: T, e: KeyboardEvent, opts?: ContextMenuOpenOptions): boolean => {
      if (!isContextMenuKey(e)) return false;
      if (shouldSkipContextEvent(e, opts)) return false;
      e.preventDefault();
      e.stopPropagation();
      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      const currentEl = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
      const anchorEl = opts?.origin ?? targetEl ?? currentEl;
      const rect = anchorEl?.getBoundingClientRect();
      const anchor: Point = rect ? { x: rect.left + 8, y: rect.bottom } : { x: 8, y: 8 };
      const origin = opts?.origin !== undefined ? opts.origin : (targetEl ?? currentEl);
      setMenu({ data, anchor, origin });
      return true;
    },
    [],
  );

  return { menu, openAt, close, handleContextMenu, handleKeyDown };
}
