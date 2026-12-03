import { visibleRange } from "../../components/virtual-window";

export const QUEUE_ROW_HEIGHT = 28;
const OVERSCAN = 6;

/** Half-open range of queue rows to render for the current scroll position. */
export function queueWindow(
  total: number,
  scrollTop: number,
  viewportHeight: number,
): { start: number; end: number } {
  return visibleRange({
    scrollTop,
    viewportHeight,
    rowHeight: QUEUE_ROW_HEIGHT,
    total,
    overscan: OVERSCAN,
  });
}

/** The scroll offset that brings row `index` into view, or `scrollTop` when it already is. */
export function revealOffset(index: number, scrollTop: number, viewportHeight: number): number {
  if (index < 0) return scrollTop;
  const top = index * QUEUE_ROW_HEIGHT;
  if (top < scrollTop) return top;
  const bottom = top + QUEUE_ROW_HEIGHT;
  return bottom > scrollTop + viewportHeight ? bottom - viewportHeight : scrollTop;
}
