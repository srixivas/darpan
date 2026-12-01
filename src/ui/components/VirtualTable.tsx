import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isAtBottom, nextView, visibleRange, type ViewState } from "./virtual-window";

export const ROW_HEIGHT = 24;
const OVERSCAN = 8;

type Props = {
  total: number;
  /** Index to keep scrolled into view (keyboard selection). */
  revealIndex?: number | undefined;
  onKeyDown?: (e: KeyboardEvent) => void;
  renderRow: (index: number, top: number) => ComponentChildren;
};

export function VirtualTable({ total, revealIndex, onKeyDown, renderRow }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const totalRef = useRef(total);
  totalRef.current = total;
  const [view, setView] = useState<ViewState>({ scrollTop: 0, height: 400 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      stick.current = isAtBottom(el.scrollTop, el.clientHeight, totalRef.current * ROW_HEIGHT);
      setView((prev) => nextView(prev, el.scrollTop, el.clientHeight));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, []);

  // Sticky tail: follow new rows only while the user was already at the bottom.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) {
      el.scrollTop = total * ROW_HEIGHT;
      setView((prev) => nextView(prev, el.scrollTop, el.clientHeight));
    }
  }, [total]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || revealIndex === undefined || revealIndex < 0) return;
    const top = revealIndex * ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight)
      el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  }, [revealIndex]);

  const { start, end } = visibleRange({
    scrollTop: view.scrollTop,
    viewportHeight: view.height,
    rowHeight: ROW_HEIGHT,
    total,
    overscan: OVERSCAN,
  });
  const rows: ComponentChildren[] = [];
  for (let i = start; i < end; i++) rows.push(renderRow(i, i * ROW_HEIGHT));

  return (
    <div
      class="vtable-scroll"
      ref={ref}
      tabIndex={0}
      role="grid"
      aria-label="HTTP history"
      aria-rowcount={total}
      onKeyDown={onKeyDown}
      data-testid="history-table"
    >
      <div class="vtable-spacer" style={{ height: `${total * ROW_HEIGHT}px` }}>
        {rows}
      </div>
    </div>
  );
}
