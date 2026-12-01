import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import { rawLanguage, type BodyKind } from "../format/raw-lang";
import { editorTheme, followTheme } from "./cm-theme";

type Props = { text: string; kind: BodyKind; testId?: string };

/**
 * Read-only CodeMirror view of one whole HTTP message, head and body in a single scroll. The head
 * is highlighted; the body stays plain because it may be any content type. Created once per mount; later props update it via transactions.
 */
export function MessageViewer({ text, kind, testId }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());

  useEffect(() => {
    const v = new EditorView({
      parent: host.current as HTMLElement,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.lineWrapping,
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
    if (!v || v.state.doc.toString() === text) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [text]);

  useEffect(() => {
    view.current?.dispatch({ effects: lang.current.reconfigure(rawLanguage(kind)) });
  }, [kind]);

  return <div class="cm-host" ref={host} data-testid={testId} />;
}
