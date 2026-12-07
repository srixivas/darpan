export type Point = { readonly x: number; readonly y: number };
export type RectSize = { readonly width: number; readonly height: number };

export type MenuNavItem = {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
};

export const MENU_EDGE_MARGIN = 8;

/** Clamps a floating menu anchor so the menu stays inside the viewport (including compact popups). */
export function clampMenuPosition(
  anchor: Point,
  menu: RectSize,
  viewport: RectSize,
  margin = MENU_EDGE_MARGIN,
): Point {
  const maxX = Math.max(margin, viewport.width - menu.width - margin);
  const maxY = Math.max(margin, viewport.height - menu.height - margin);
  return {
    x: Math.max(margin, Math.min(anchor.x, maxX)),
    y: Math.max(margin, Math.min(anchor.y, maxY)),
  };
}

export function firstEnabledIndex(items: readonly MenuNavItem[]): number {
  return items.findIndex((item) => item.enabled);
}

export function lastEnabledIndex(items: readonly MenuNavItem[]): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i]?.enabled) return i;
  }
  return -1;
}

/** Moves forward or backward from `current`, wrapping and skipping disabled items. */
export function nextEnabledIndex(
  items: readonly MenuNavItem[],
  current: number,
  delta: 1 | -1,
): number {
  const n = items.length;
  if (n === 0) return -1;
  if (current < 0 || current >= n) {
    return delta === 1 ? firstEnabledIndex(items) : lastEnabledIndex(items);
  }
  for (let step = 1; step <= n; step += 1) {
    const idx = (current + delta * step + n) % n;
    if (items[idx]?.enabled) return idx;
  }
  return -1;
}

/** Finds the next enabled item whose label starts with the typed single character. */
export function typeAheadIndex(
  items: readonly MenuNavItem[],
  current: number,
  char: string,
): number {
  const needle = char.trim().toLowerCase();
  if (needle.length !== 1 || items.length === 0) return -1;
  const n = items.length;
  const start = current >= 0 && current < n ? (current + 1) % n : 0;
  for (let step = 0; step < n; step += 1) {
    const idx = (start + step) % n;
    const item = items[idx];
    if (item?.enabled && item.label.trim().toLowerCase().startsWith(needle)) {
      return idx;
    }
  }
  return -1;
}

/** Resolves keyboard navigation inside an ARIA menu; returns null when the key is not navigational. */
export function menuKeyNextIndex(
  items: readonly MenuNavItem[],
  current: number,
  key: string,
  hasModifier: boolean,
): number | null {
  if (hasModifier) return null;
  switch (key) {
    case "ArrowDown":
      return nextEnabledIndex(items, current, 1);
    case "ArrowUp":
      return nextEnabledIndex(items, current, -1);
    case "Home":
      return firstEnabledIndex(items);
    case "End":
      return lastEnabledIndex(items);
    default:
      if (key.length === 1 && key.trim().length === 1) {
        const idx = typeAheadIndex(items, current, key);
        return idx >= 0 ? idx : null;
      }
      return null;
  }
}

let activeClose: (() => void) | null = null;

/**
 * Ensures at most one floating menu (`ActionMenu`, `convert-menu`, or `ActionBar` overflow)
 * is open at a time across the document.
 */
export function claimActiveMenu(close: () => void): () => void {
  if (activeClose && activeClose !== close) {
    const prev = activeClose;
    activeClose = null;
    prev();
  }
  activeClose = close;
  return () => {
    if (activeClose === close) activeClose = null;
  };
}

export function closeActiveMenu(): void {
  if (!activeClose) return;
  const prev = activeClose;
  activeClose = null;
  prev();
}
