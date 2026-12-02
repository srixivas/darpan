import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import { rawLanguage, type BodyKind } from "../format/raw-lang";
import { editorTheme, followTheme } from "./cm-theme";
import { convertMenu } from "./convert-menu";
import { useHighlightSpan, type HighlightSpan } from "./highlight-span";

type Props = {
  text: string;
  kind: BodyKind;
  testId?: string;
  highlightSpan?: HighlightSpan | null;
};

/**
 * Read-only CodeMirror view of one whole HTTP message, head and body in a single scroll. Highlighting
 * covers the start line, headers, and JSON/markup/form bodies. Created once per mount; later props
 * update it via transactions.
 */
export function MessageViewer({ text, kind, testId, highlightSpan }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());
  const lastText = useRef(text.replace(/\r\n/g, "\n"));
  const lastKind = useRef(kind);

  useEffect(() => {
    const v = new EditorView({
      parent: host.current as HTMLElement,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({ tabindex: "0", "aria-readonly": "true" }),
          EditorView.lineWrapping,
          convertMenu,
          editorTheme(),
          lang.current.of(rawLanguage(kind)),
        ],
      }),
    });
    view.current = v;
    const unfollow = followTheme(v);
    return () => {
      unfollow();
      v.destroy();
    };
    // Mount-once on purpose; the effects below push changes into this view.
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const normalized = text.replace(/\r\n/g, "\n");
    if (lastText.current === normalized || v.state.doc.toString() === normalized) {
      lastText.current = normalized;
      return;
    }
    lastText.current = normalized;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [text]);

  useEffect(() => {
    const v = view.current;
    if (!v || lastKind.current === kind) return;
    lastKind.current = kind;
    v.dispatch({ effects: lang.current.reconfigure(rawLanguage(kind)) });
  }, [kind]);

  useHighlightSpan(view, highlightSpan);

  return <div class="cm-host" ref={host} data-testid={testId} />;
}
