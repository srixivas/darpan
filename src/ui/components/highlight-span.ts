import { EditorView } from "@codemirror/view";
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

export type HighlightSpan = {
  start: number;
  end: number;
  seq: number;
};

/** Clamps a LF-normalized span to the active CodeMirror document length. */
export function clampHighlightSpan(
  span: HighlightSpan,
  docLength: number,
): { anchor: number; head: number } {
  const max = Math.max(0, docLength);
  const anchor = Math.max(0, Math.min(span.start, max));
  const head = Math.max(anchor, Math.min(span.end, max));
  return { anchor, head };
}

/** Selects and scrolls to a requested highlight span inside an EditorView when `seq` changes. */
export function useHighlightSpan(
  view: RefObject<EditorView | null>,
  highlightSpan: HighlightSpan | null | undefined,
): void {
  const lastSeq = useRef<number | null>(null);

  useEffect(() => {
    const v = view.current;
    if (!v || !highlightSpan || lastSeq.current === highlightSpan.seq) return;
    lastSeq.current = highlightSpan.seq;
    const { anchor, head } = clampHighlightSpan(highlightSpan, v.state.doc.length);
    v.dispatch({
      selection: { anchor, head },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
    v.focus();
  }, [view, highlightSpan]);
}
