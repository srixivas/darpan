export type WindowInput = {
  scrollTop: number;
  viewportHeight: number;
  rowHeight: number;
  total: number;
  overscan: number;
};

/** Half-open [start, end) range of rows to render for a fixed-height list. */
export function visibleRange(i: WindowInput): { start: number; end: number } {
  const first = Math.floor(i.scrollTop / i.rowHeight);
  const last = Math.ceil((i.scrollTop + i.viewportHeight) / i.rowHeight);
  const start = Math.max(0, Math.min(first - i.overscan, i.total));
  const end = Math.max(start, Math.min(last + i.overscan, i.total));
  return { start, end };
}

const BOTTOM_TOLERANCE = 8;

/** Whether the viewport is (nearly) at the end; drives the sticky tail. */
export function isAtBottom(
  scrollTop: number,
  viewportHeight: number,
  contentHeight: number,
): boolean {
  return scrollTop + viewportHeight >= contentHeight - BOTTOM_TOLERANCE;
}

export type ViewState = { scrollTop: number; height: number };

/** Returns `prev` when nothing changed so a state setter bails out of re-rendering. */
export function nextView(prev: ViewState, scrollTop: number, height: number): ViewState {
  return prev.scrollTop === scrollTop && prev.height === height ? prev : { scrollTop, height };
}
